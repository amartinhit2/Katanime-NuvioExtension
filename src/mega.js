'use strict'

const { File } = require('megajs')
const { normalizeMegaUrl } = require('./katanime')
const {
  hash,
  isAbortError,
  parseRange,
  signToken,
  verifyToken
} = require('./util')

const MIME_TYPES = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mkv: 'video/x-matroska',
  webm: 'video/webm',
  avi: 'video/x-msvideo',
  mov: 'video/quicktime',
  ts: 'video/mp2t',
  m2ts: 'video/mp2t',
  flv: 'video/x-flv',
  wmv: 'video/x-ms-wmv',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  srt: 'text/plain; charset=utf-8',
  vtt: 'text/vtt; charset=utf-8'
}

function mimeTypeFor(name) {
  const match = /\.([a-z0-9]{2,5})$/i.exec(String(name || ''))
  return match ? MIME_TYPES[match[1].toLowerCase()] || 'application/octet-stream' : 'application/octet-stream'
}

function contentDisposition(name) {
  const safe = String(name || 'video.mp4').replace(/["\\\r\n]/g, '_').slice(0, 180)
  const encoded = encodeURIComponent(safe).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
  return `inline; filename="${safe.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encoded}`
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

class MegaService {
  constructor({ config, cache, logger }) {
    this.config = config
    this.cache = cache
    this.logger = logger
    this.maxConnections = Number(config.mega?.maxConnections) || 1
    this.tokenTtlMs = Number(config.tokenTtlHours) * 60 * 60 * 1000
  }

  async getFileInfo(megaUrl, force = false) {
    const normalized = normalizeMegaUrl(megaUrl)
    if (!normalized) throw new Error('URL de Mega invalida')

    const key = `mega:file:${hash(normalized)}`
    if (force) this.cache.delete(key)

    return this.cache.wrap(key, 2 * 60 * 60 * 1000, async () => {
      const file = File.fromURL(normalized)
      await file.loadAttributes()
      if (!file.size) throw new Error('Mega no devolvio el tamano del archivo')

      return {
        file,
        url: normalized,
        name: file.name || `video-${hash(normalized).slice(0, 8)}.mp4`,
        size: Number(file.size)
      }
    })
  }

  createToken(megaUrl, name) {
    const normalized = normalizeMegaUrl(megaUrl)
    if (!normalized) throw new Error('URL de Mega invalida')
    return signToken({
      u: normalized,
      n: String(name || '').slice(0, 220),
      e: Date.now() + this.tokenTtlMs
    }, this.config.secret)
  }

  verifyToken(token) {
    const payload = verifyToken(token, this.config.secret)
    if (!payload) return null
    const normalized = normalizeMegaUrl(payload.u)
    if (!normalized) return null
    return { ...payload, u: normalized }
  }

  async getStream(info, start, end) {
    return info.file.download({
      start,
      end,
      maxConnections: this.maxConnections,
      forceHttps: true,
      handleRetries: 2
    })
  }

  async proxy(req, res, token, { onBytes } = {}) {
    const payload = this.verifyToken(token)
    if (!payload) {
      res.writeHead(410, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store'
      })
      res.end('El enlace del addon ha caducado. Vuelve a abrir el episodio para generar uno nuevo.')
      return
    }

    let info
    try {
      info = await this.getFileInfo(payload.u)
    } catch (error) {
      this.logger.warn(`[mega] no se pudo abrir ${payload.u}: ${error.message}`)
      res.writeHead(502, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'no-store'
      })
      res.end('No se pudo abrir el archivo de Mega. Puede haber sido eliminado o Mega estar limitando las descargas.')
      return
    }

    const name = payload.n || info.name
    const mime = mimeTypeFor(name || info.name)
    const baseHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': 'Range, Content-Type, Accept, Origin',
      'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Type, Content-Disposition',
      'Access-Control-Max-Age': '86400',
      'Accept-Ranges': 'bytes',
      'Content-Type': mime,
      'Content-Disposition': contentDisposition(name || info.name),
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'cross-origin'
    }

    if (req.method === 'HEAD') {
      res.writeHead(200, {
        ...baseHeaders,
        'Content-Length': String(info.size)
      })
      res.end()
      return
    }

    const range = parseRange(req.headers.range, info.size)
    if (range && range.unsatisfiable) {
      res.writeHead(416, {
        ...baseHeaders,
        'Content-Range': `bytes */${info.size}`,
        'Content-Length': '0'
      })
      res.end()
      return
    }

    const start = range ? range.start : 0
    const end = range ? range.end : info.size - 1
    const length = end - start + 1
    const status = range ? 206 : 200

    const headers = {
      ...baseHeaders,
      'Content-Length': String(length)
    }
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`

    res.writeHead(status, headers)
    if (res.req?.method === 'HEAD') {
      res.end()
      return
    }

    let stream
    try {
      stream = await this.getStream(info, start, end)
    } catch (error) {
      this.logger.warn(`[mega] error creando stream: ${error.message}`)
      res.destroy()
      return
    }

    // megajs aborta su fetch interno al cerrar el stream y puede emitir un
    // AbortError sin oyente cuando el reproductor corta la conexion. Sin este
    // listener, Node lo trata como excepcion no capturada y tumba el servidor.
    stream.on('error', (error) => {
      if (isAbortError(error)) return
      this.logger.debug(`[mega] error del stream: ${error.message}`)
    })

    const closeHandler = () => {
      if (stream && !stream.destroyed) stream.destroy()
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
    } catch (error) {
      if (isAbortError(error)) {
        this.logger.debug('[mega] el reproductor corto la descarga')
      } else {
        this.logger.warn(`[mega] descarga interrumpida: ${error.message}`)
      }
      if (!res.headersSent) {
        res.writeHead(502, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Access-Control-Allow-Origin': '*'
        })
        res.end('Error descargando de Mega.')
      } else if (!res.destroyed) {
        res.destroy()
      }
    } finally {
      req.off('aborted', closeHandler)
      res.off('close', closeHandler)
      if (stream && !stream.destroyed) stream.destroy()
    }
  }
}

module.exports = {
  MegaService,
  contentDisposition,
  mimeTypeFor
}
