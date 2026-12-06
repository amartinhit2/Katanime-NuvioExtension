'use strict'

const dns = require('dns')
const net = require('net')
const { Readable } = require('stream')
const { isAbortError, signToken, verifyToken } = require('./util')
const { contentDisposition, mimeTypeFor } = require('./mega')

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308])
const HLS_CONTENT_TYPES = /(mpegurl|m3u8)/i
const HLS_EXTENSION = /\.m3u8(?:[?#]|$)/i
const MAX_PLAYLIST_BYTES = 4 * 1024 * 1024

const BLOCKED_HOSTS = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata',
  'metadata.google.internal',
  'instance-data',
  'kubernetes.default',
  'kubernetes.default.svc'
])

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.home.arpa', '.lan', '.intranet']

const ALLOWED_UPSTREAM_HEADERS = new Set([
  'accept',
  'accept-language',
  'cookie',
  'origin',
  'referer',
  'user-agent'
])

// Rangos IPv4 que nunca deben ser accesibles desde el proxy (SSRF).
const IPV4_BLOCKS = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4]
]

function ipv4ToInt(value) {
  const parts = String(value).split('.')
  if (parts.length !== 4) return null
  let result = 0
  for (const part of parts) {
    const number = Number(part)
    if (!Number.isInteger(number) || number < 0 || number > 255) return null
    result = (result << 8) + number
  }
  return result >>> 0
}

function isPrivateIpv4(value) {
  const address = ipv4ToInt(value)
  if (address === null) return false
  return IPV4_BLOCKS.some(([base, bits]) => {
    const network = ipv4ToInt(base)
    if (network === null) return false
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
    return (address & mask) === (network & mask)
  })
}

function isPrivateIpv6(value) {
  const text = String(value).toLowerCase().replace(/%.+$/, '')
  if (!net.isIPv6(text)) return false

  if (text === '::' || text === '::1') return true

  // IPv4 mapeada (::ffff:192.168.1.1) o compatible (::192.168.1.1).
  const mapped = /(?:^|:)((?:\d{1,3}\.){3}\d{1,3})$/.exec(text)
  if (mapped && isPrivateIpv4(mapped[1])) return true

  const first = text.split(':')[0]
  if (!first) return false
  const group = parseInt(first, 16)
  if (!Number.isFinite(group)) return false

  // fe80::/10 (link-local), fc00::/7 (unique local), ff00::/8 (multicast).
  if ((group & 0xffc0) === 0xfe80) return true
  if ((group & 0xfe00) === 0xfc00) return true
  if ((group & 0xff00) === 0xff00) return true
  // 2001:db8::/32 (documentacion).
  if (first === '2001' && text.startsWith('2001:db8:')) return true

  return false
}

function isPrivateIp(value) {
  const text = String(value || '').trim()
  if (net.isIPv4(text)) return isPrivateIpv4(text)
  if (net.isIPv6(text)) return isPrivateIpv6(text)
  return false
}

function isBlockedHostname(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.+$/, '')
  if (!host) return true
  if (BLOCKED_HOSTS.has(host)) return true
  if (BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true
  // Un hostname sin puntos se resuelve por busqueda local: no lo permitimos.
  if (!host.includes('.') && !net.isIP(host)) return true
  return false
}

function normalizeUpstreamHeaders(headers) {
  const result = {}
  if (!headers || typeof headers !== 'object') return result
  for (const [rawName, rawValue] of Object.entries(headers)) {
    const name = String(rawName).toLowerCase()
    if (!ALLOWED_UPSTREAM_HEADERS.has(name)) continue
    if (rawValue === undefined || rawValue === null) continue
    const value = String(rawValue).replace(/[\r\n]/g, ' ').trim()
    if (!value) continue
    result[name] = value.slice(0, 2048)
  }
  return result
}

function baseNameFor(url) {
  try {
    const path = new URL(url).pathname
    const name = decodeURIComponent(path.split('/').filter(Boolean).pop() || '')
    return name.replace(/[^\w.\-]+/g, '_').slice(0, 120)
  } catch {
    return ''
  }
}

function isHls(url, contentType) {
  return HLS_CONTENT_TYPES.test(String(contentType || '')) || HLS_EXTENSION.test(String(url || ''))
}

function waitForDrain(response) {
  return new Promise((resolve) => {
    const onDrain = () => {
      cleanup()
      resolve(true)
    }
    const onClose = () => {
      cleanup()
      resolve(false)
    }
    const cleanup = () => {
      response.off('drain', onDrain)
      response.off('close', onClose)
    }
    response.on('drain', onDrain)
    response.on('close', onClose)
  })
}

function sendPlain(res, status, message) {
  const body = String(message)
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store'
  })
  res.end(body)
}

async function readTextLimited(response, limit = MAX_PLAYLIST_BYTES) {
  if (!response.body) return ''
  const chunks = []
  let total = 0
  for await (const chunk of Readable.fromWeb(response.body)) {
    total += chunk.length
    if (total > limit) throw new Error('La lista HLS es demasiado grande')
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks).toString('utf8')
}

function rewritePlaylist(text, baseUrl, makeProxyUrl) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n')
  const output = []

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) {
      output.push(line)
      continue
    }

    if (trimmed.startsWith('#')) {
      // Reescritura de URI="..." en EXT-X-KEY, EXT-X-MAP, EXT-X-MEDIA, etc.
      output.push(line.replace(/URI="([^"]+)"/gi, (match, uri) => {
        const proxied = makeProxyUrl(uri, baseUrl)
        return proxied ? `URI="${proxied}"` : match
      }))
      continue
    }

    const proxied = makeProxyUrl(trimmed, baseUrl)
    output.push(proxied || line)
  }

  return output.join('\n')
}

class ProxyService {
  constructor({
    config,
    cache,
    logger = console,
    lookup = dns.promises.lookup,
    fetchImpl = fetch
  }) {
    this.config = config || {}
    this.cache = cache
    this.logger = logger
    this.lookup = lookup
    this.fetchImpl = fetchImpl
    this.secret = this.config.secret
    this.timeoutMs = Number(this.config.requestTimeoutMs) || 15000
    this.userAgent = this.config.katanime?.userAgent || DEFAULT_UA
    this.tokenTtlMs = (Number(this.config.proxyTokenTtlHours) || Number(this.config.tokenTtlHours) || 12) * 60 * 60 * 1000
    this.maxRedirects = 5
    this.dnsTtlMs = Number(this.config.proxyDnsCacheMs) || 5 * 60 * 1000
    this.dnsCache = new Map()
  }

  createToken({ url, headers, name, type } = {}, ttlMs = this.tokenTtlMs) {
    let target
    try {
      target = new URL(String(url || ''))
    } catch {
      throw new Error('URL de proxy invalida')
    }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
      throw new Error('URL de proxy no permitida')
    }

    const payload = {
      u: target.toString(),
      h: normalizeUpstreamHeaders(headers),
      t: type === 'hls' ? 'hls' : type === 'mp4' ? 'mp4' : 'auto',
      e: Date.now() + Math.max(60000, Number(ttlMs) || this.tokenTtlMs)
    }
    if (name) payload.n = String(name).slice(0, 180)

    return signToken(payload, this.secret)
  }

  verifyToken(token) {
    const payload = verifyToken(token, this.secret)
    if (!payload || typeof payload.u !== 'string') return null
    let target
    try {
      target = new URL(payload.u)
    } catch {
      return null
    }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return null
    return {
      ...payload,
      u: target.toString(),
      h: normalizeUpstreamHeaders(payload.h)
    }
  }

  async resolveHost(hostname) {
    const host = String(hostname || '').toLowerCase()
    const cached = this.dnsCache.get(host)
    if (cached && cached.expiresAt > Date.now()) return cached.addresses

    let addresses
    if (net.isIP(host)) {
      addresses = [{ address: host, family: net.isIPv6(host) ? 6 : 4 }]
    } else {
      const result = await this.lookup(host, { all: true, verbatim: true })
      addresses = Array.isArray(result) ? result : [{ address: result?.address, family: result?.family }]
    }

    const normalized = addresses
      .filter((entry) => entry && entry.address)
      .map((entry) => ({ address: String(entry.address), family: Number(entry.family) || (net.isIPv6(entry.address) ? 6 : 4) }))

    if (!normalized.length) throw new Error(`No se pudo resolver ${host}`)
    if (this.dnsTtlMs > 0) {
      this.dnsCache.set(host, { addresses: normalized, expiresAt: Date.now() + this.dnsTtlMs })
      if (this.dnsCache.size > 2000) {
        const oldest = this.dnsCache.keys().next().value
        if (oldest !== undefined) this.dnsCache.delete(oldest)
      }
    }
    return normalized
  }

  async assertSafeUrl(value) {
    let target
    try {
      target = new URL(String(value || ''))
    } catch {
      throw new Error('URL invalida')
    }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
      throw new Error('Protocolo no permitido')
    }
    if (target.username || target.password) throw new Error('Credenciales en URL no permitidas')

    const hostname = target.hostname.toLowerCase()
    if (isBlockedHostname(hostname)) throw new Error('Host no permitido')

    const addresses = await this.resolveHost(hostname)
    for (const entry of addresses) {
      if (isPrivateIp(entry.address)) {
        throw new Error('El host apunta a una red privada')
      }
    }
    return target
  }

  async fetchUpstream(url, { method = 'GET', headers = {}, signal } = {}) {
    let current = String(url)

    for (let hop = 0; hop <= this.maxRedirects; hop += 1) {
      await this.assertSafeUrl(current)
      const response = await this.fetchImpl(current, {
        method,
        headers,
        redirect: 'manual',
        signal
      })

      if (!REDIRECT_STATUS.has(response.status)) {
        return { response, url: current }
      }

      const location = response.headers.get('location')
      if (!location) return { response, url: current }
      try {
        await response.body?.cancel?.()
      } catch {
        // El cuerpo de la redireccion no es relevante.
      }
      current = new URL(location, current).toString()
    }

    throw new Error('Demasiadas redirecciones')
  }

  async proxy(req, res, token, { onBytes } = {}) {
    const payload = this.verifyToken(token)
    if (!payload) {
      sendPlain(res, 410, 'El enlace del addon ha caducado. Vuelve a abrir el episodio para generar uno nuevo.')
      return
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'Range, Content-Type, Accept, Origin',
        'Access-Control-Max-Age': '86400'
      })
      res.end()
      return
    }

    try {
      await this.serve(req, res, payload, { onBytes })
    } catch (error) {
      if (isAbortError(error)) {
        this.logger.debug('[proxy] el reproductor corto la conexion')
        return
      }
      this.logger.warn(`[proxy] ${error.message}`)
      if (!res.headersSent) {
        sendPlain(res, 502, 'No se pudo obtener el video desde el servidor de origen.')
      } else if (!res.destroyed) {
        res.destroy()
      }
    }
  }

  upstreamHeaders(payload, req) {
    const headers = {
      'User-Agent': this.userAgent,
      Accept: '*/*',
      ...(payload.h || {})
    }
    if (req.headers.range) headers.Range = String(req.headers.range)
    if (req.headers['accept-language'] && !headers['accept-language']) {
      headers['Accept-Language'] = String(req.headers['accept-language'])
    }
    return headers
  }

  async serve(req, res, payload, { onBytes } = {}) {
    const method = req.method === 'HEAD' ? 'HEAD' : 'GET'
    const headers = this.upstreamHeaders(payload, req)

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    if (typeof timer.unref === 'function') timer.unref()

    let upstream
    let finalUrl
    try {
      const result = await this.fetchUpstream(payload.u, {
        method,
        headers,
        signal: controller.signal
      })
      upstream = result.response
      finalUrl = result.url
    } catch (error) {
      clearTimeout(timer)
      throw error
    } finally {
      clearTimeout(timer)
    }

    const contentType = upstream.headers.get('content-type') || ''
    const hls = isHls(finalUrl, contentType)

    if (upstream.status === 416) {
      // El reproductor pidio un rango fuera del archivo: conservamos la
      // cabecera Content-Range para que pueda recalcular el rango valido.
      const headers = {
        ...this.corsHeaders(),
        'Content-Type': 'text/plain; charset=utf-8',
        'Accept-Ranges': upstream.headers.get('accept-ranges') || 'bytes',
        'Cache-Control': 'no-store'
      }
      const contentRange = upstream.headers.get('content-range')
      if (contentRange) headers['Content-Range'] = contentRange
      res.writeHead(416, headers)
      res.end()
      return
    }

    if (upstream.status >= 400) {
      const text = await upstream.text().catch(() => '')
      sendPlain(res, upstream.status, text.slice(0, 400) || `Origen respondio ${upstream.status}`)
      return
    }

    if (hls && method !== 'HEAD') {
      const text = await readTextLimited(upstream)
      const body = rewritePlaylist(text, finalUrl, (uri, base) => {
        const absolute = this.resolveUri(uri, base)
        if (!absolute) return null
        const token = this.createToken({
          url: absolute,
          headers: payload.h,
          name: baseNameFor(absolute),
          type: /\.m3u8(?:[?#]|$)/i.test(absolute) ? 'hls' : 'auto'
        })
        return `/proxy/${token}`
      })

      const buffer = Buffer.from(body, 'utf8')
      res.writeHead(200, {
        ...this.corsHeaders(),
        'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'Content-Length': String(buffer.length),
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'X-Content-Type-Options': 'nosniff'
      })
      res.end(buffer)
      return
    }

    const name = payload.n || baseNameFor(finalUrl) || 'video.mp4'
    const mime = this.mimeFor(contentType, name, finalUrl)
    const responseHeaders = {
      ...this.corsHeaders(),
      'Content-Type': mime,
      'Accept-Ranges': upstream.headers.get('accept-ranges') || 'bytes',
      'Cache-Control': upstream.headers.get('cache-control') || 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'cross-origin'
    }

    const length = upstream.headers.get('content-length')
    // fetch descomprime el cuerpo, asi que Content-Length del origen solo es
    // valido cuando no habia Content-Encoding.
    const encoding = upstream.headers.get('content-encoding')
    if (length && !encoding) responseHeaders['Content-Length'] = length
    const contentRange = upstream.headers.get('content-range')
    if (contentRange) responseHeaders['Content-Range'] = contentRange
    const etag = upstream.headers.get('etag')
    if (etag) responseHeaders.ETag = etag
    const lastModified = upstream.headers.get('last-modified')
    if (lastModified) responseHeaders['Last-Modified'] = lastModified
    if (!hls && mime.startsWith('video/')) {
      responseHeaders['Content-Disposition'] = contentDisposition(name)
    }

    res.writeHead(upstream.status, responseHeaders)

    if (method === 'HEAD' || !upstream.body) {
      res.end()
      return
    }

    const stream = Readable.fromWeb(upstream.body)
    const closeHandler = () => {
      if (!stream.destroyed) stream.destroy()
    }
    req.once('aborted', closeHandler)
    res.once('close', closeHandler)

    try {
      for await (const chunk of stream) {
        if (res.destroyed || res.writableEnded) break
        if (typeof onBytes === 'function') onBytes(chunk.length)
        if (!res.write(chunk)) {
          const open = await waitForDrain(res)
          if (!open) break
        }
      }
      if (!res.writableEnded && !res.destroyed) res.end()
    } finally {
      req.off('aborted', closeHandler)
      res.off('close', closeHandler)
      if (!stream.destroyed) stream.destroy()
    }
  }

  resolveUri(uri, base) {
    const text = String(uri || '').trim()
    if (!text || /^(?:data|blob|javascript):/i.test(text)) return null
    try {
      return new URL(text, base).toString()
    } catch {
      return null
    }
  }

  mimeFor(contentType, name, url) {
    const type = String(contentType || '').split(';')[0].trim().toLowerCase()
    if (type && type !== 'application/octet-stream' && type !== 'binary/octet-stream' && type !== 'text/plain') {
      return type
    }
    if (HLS_EXTENSION.test(String(url || '')) || HLS_EXTENSION.test(String(name || ''))) {
      return 'application/vnd.apple.mpegurl'
    }
    const byName = mimeTypeFor(name || baseNameFor(url))
    if (byName !== 'application/octet-stream') return byName
    if (/\.ts(?:[?#]|$)/i.test(url)) return 'video/mp2t'
    if (/\.m4s(?:[?#]|$)/i.test(url)) return 'video/iso.segment'
    return 'application/octet-stream'
  }

  corsHeaders() {
    return {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': 'Range, Content-Type, Accept, Origin',
      'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Type, Content-Disposition',
      'Access-Control-Max-Age': '86400'
    }
  }
}

module.exports = {
  ProxyService,
  isPrivateIp,
  normalizeUpstreamHeaders,
  rewritePlaylist
}
