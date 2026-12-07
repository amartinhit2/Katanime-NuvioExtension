'use strict'

const crypto = require('crypto')
const { HttpClient } = require('./http')
const { decodeEntities, hash, withTimeout } = require('./util')

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

const HOST_LABELS = {
  mega: 'Mega',
  voe: 'VOE',
  filemoon: 'FileMoon',
  mp4upload: 'Mp4Upload',
  streamtape: 'Streamtape',
  lulustream: 'LuluStream',
  hexupload: 'Hexupload',
  doodstream: 'Doodstream',
  mediafire: 'Mediafire',
  animeyt: 'AnimeYT',
  external: 'Enlace'
}

const HOST_ALIASES = {
  'filemoon.sx': 'filemoon',
  'filemoon.to': 'filemoon',
  'byse': 'filemoon',
  'bysetayico': 'filemoon',
  'mp4upload': 'mp4upload',
  'streamtape': 'streamtape',
  'streamtape.to': 'streamtape',
  'lulu': 'lulustream',
  'lulustream': 'lulustream',
  'luluvdo': 'lulustream',
  'hexupload': 'hexupload',
  'hexload': 'hexupload',
  'dood': 'doodstream',
  'doodstream': 'doodstream',
  'dsvplay': 'doodstream',
  'playmogo': 'doodstream',
  'mediafire': 'mediafire',
  'voe': 'voe',
  'voe.sx': 'voe',
  'mega': 'mega',
  'mega.nz': 'mega'
}

function hostLabel(host) {
  return HOST_LABELS[host] || HOST_LABELS.external
}

function safeHostname(url) {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return ''
  }
}

function detectHost(url, name) {
  const label = String(name || '').toLowerCase().replace(/[^a-z0-9.]/g, '')
  const host = safeHostname(url)

  // Ojo: "omega" contiene "mega"; solo aceptamos la etiqueta exacta.
  if (/^mega(?:\.nz)?$/.test(label) || /(^|\.)mega\.nz$/.test(host)) return 'mega'
  if (label.includes('filemoon') || /(^|\.)(bysetayico|filemoon)\./.test(host) || /owphbf24|fpgvjbo/.test(host)) return 'filemoon'
  if (label.includes('mp4upload') || /(^|\.)mp4upload\.com$/.test(host)) return 'mp4upload'
  if (label.includes('streamtape') || /(^|\.)streamtape\.(com|to|net)$/.test(host)) return 'streamtape'
  if (label.includes('lulu') || /(^|\.)(lulustream|luluvdo|lulu)\./.test(host)) return 'lulustream'
  if (label.includes('hexupload') || label.includes('hexload') || /(^|\.)(hexupload|hexload)\./.test(host)) return 'hexupload'
  if (label.includes('dood') || /(^|\.)(doodstream|dood|dsvplay|playmogo|d000d)\./.test(host)) return 'doodstream'
  if (label.includes('mediafire') || /(^|\.)mediafire\.com$/.test(host)) return 'mediafire'
  if (label.includes('animeyt') || /(^|\.)animeyt\.cc$/.test(host)) return 'animeyt'
  if (label.includes('voe') || /(^|\.)voe\.sx$/.test(host)) return 'voe'

  return 'external'
}

function typeForUrl(url) {
  return /\.m3u8(?:[?#]|$)/i.test(String(url)) || /mpegurl/i.test(String(url)) ? 'hls' : 'mp4'
}

function normalizeMediaUrl(value) {
  if (!value) return null
  let text = decodeEntities(String(value)).replace(/\\\//g, '/').trim()
  if (text.startsWith('//')) text = `https:${text}`
  if (!/^https?:\/\//i.test(text)) return null
  return text
}

// ---------------------------------------------------------------------------
// VOE
// ---------------------------------------------------------------------------

function rot13(value) {
  return String(value).replace(/[a-zA-Z]/g, (char) => {
    const base = char <= 'Z' ? 65 : 97
    return String.fromCharCode((char.charCodeAt(0) - base + 13) % 26 + base)
  })
}

function decodeVoeConfig(payload) {
  let text = rot13(String(payload))
  for (const token of ['@$', '^^', '~@', '%?', '*~', '!!', '#&']) {
    text = text.split(token).join('_')
  }
  text = text.split('_').join('')
  let binary = Buffer.from(text, 'base64').toString('binary')
  binary = [...binary].map((char) => String.fromCharCode(char.charCodeAt(0) - 3)).join('')
  binary = [...binary].reverse().join('')
  return JSON.parse(Buffer.from(binary, 'base64').toString('utf8'))
}

function parseVoeConfigFromHtml(html) {
  const scripts = [...String(html).matchAll(/<script[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi)]
  for (const match of scripts) {
    try {
      const parsed = JSON.parse(match[1])
      if (!Array.isArray(parsed) || typeof parsed[0] !== 'string') continue
      const config = decodeVoeConfig(parsed[0])
      if (config && (config.source || config.direct_access_url)) return config
    } catch {
      // Algunos scripts application/json no son la configuracion del reproductor.
    }
  }
  return null
}

async function fetchVoePage(service, url, referer, depth = 0) {
  const { response, text } = await service.http.text(url, { referer: referer || 'https://voe.sx/' })
  const config = parseVoeConfigFromHtml(text)
  if (config) return { response, text, config }

  // VOE puede responder con una redireccion hecha en JavaScript.
  const redirect = /window\.location\.href\s*=\s*['"](https?:\/\/[^'"]+)['"]/i.exec(text) ||
    /location\.href\s*=\s*['"](https?:\/\/[^'"]+)['"]/i.exec(text)
  if (redirect && depth < 3) {
    const next = new URL(redirect[1], response.url || url).toString()
    if (next !== url) return fetchVoePage(service, next, referer || url, depth + 1)
  }

  return { response, text, config: null }
}

async function extractVoe(service, url, referer) {
  const { response, text, config } = await fetchVoePage(service, url, referer)
  if (!config) throw new Error('VOE: no se encontro la configuracion del reproductor')
  const mediaUrl = normalizeMediaUrl(config.direct_access_url) || normalizeMediaUrl(config.source)
  if (!mediaUrl) throw new Error('VOE: no se encontro un enlace de video')
  const pageUrl = response.url || url
  return {
    url: mediaUrl,
    type: config.direct_access_url ? 'mp4' : 'hls',
    headers: { Referer: pageUrl, Origin: new URL(pageUrl).origin },
    name: config.title || 'video.mp4'
  }
}

// ---------------------------------------------------------------------------
// Mp4Upload
// ---------------------------------------------------------------------------

function parseMp4Upload(html) {
  const text = String(html)
  const patterns = [
    /player\.src\(\s*\{[^}]*?\bsrc\s*:\s*["']([^"']+)["']/i,
    /\bsources\s*:\s*\[\s*\{[^}]*?\bfile\s*:\s*["']([^"']+)["']/i,
    /\bsrc\s*:\s*["'](https?:\/\/[^"']+\.(?:mp4|m3u8)[^"']*)["']/i,
    /["'](https?:\/\/[^"']+\.(?:mp4|m3u8)(?:\?[^"']*)?)["']/i
  ]
  for (const pattern of patterns) {
    const match = pattern.exec(text)
    if (!match) continue
    const mediaUrl = normalizeMediaUrl(match[1])
    if (mediaUrl) return { url: mediaUrl, type: typeForUrl(mediaUrl) }
  }
  return null
}

async function extractMp4Upload(service, url) {
  const { response, text } = await service.http.text(url, { referer: 'https://www.mp4upload.com/' })
  const parsed = parseMp4Upload(text)
  if (!parsed) throw new Error('Mp4Upload: no se encontro el archivo')
  const pageUrl = response.url || url
  return {
    ...parsed,
    headers: { Referer: 'https://www.mp4upload.com/', Origin: new URL(pageUrl).origin }
  }
}

// ---------------------------------------------------------------------------
// Mediafire
// ---------------------------------------------------------------------------

function parseMediafire(html) {
  const text = String(html)
  const patterns = [
    /<a[^>]*id=["']downloadButton["'][^>]*href=["']([^"']+)["']/i,
    /<a[^>]*href=["'](https?:\/\/download[^"']+)["'][^>]*id=["']downloadButton["']/i,
    /<a[^>]*class=["'][^"']*popsok[^"']*["'][^>]*href=["']([^"']+)["']/i,
    /["'](https?:\/\/download[^"']+\.(?:mp4|mkv|webm)[^"']*)["']/i
  ]
  for (const pattern of patterns) {
    const match = pattern.exec(text)
    if (!match) continue
    const mediaUrl = normalizeMediaUrl(match[1])
    if (mediaUrl) return { url: mediaUrl, type: typeForUrl(mediaUrl) }
  }
  return null
}

async function extractMediafire(service, url) {
  const { response, text } = await service.http.text(url, { referer: 'https://www.mediafire.com/' })
  const parsed = parseMediafire(text)
  if (!parsed) throw new Error('Mediafire: no se encontro el enlace de descarga')
  return { ...parsed, headers: { Referer: response.url || url } }
}

// ---------------------------------------------------------------------------
// Streamtape
// ---------------------------------------------------------------------------

function parseStreamtape(html) {
  const text = String(html)
  const container = /id=["'](?:robotlink|ideoolink)["'][^>]*>([\s\S]*?)<\/div>/i.exec(text)
  let raw = container ? container[1] : ''
  if (!raw) {
    const match = /["']((?:\/\/|https?:\/\/)[^"']*\/get_video\?[^"']+)["']/i.exec(text)
    raw = match ? match[1] : ''
  }
  raw = decodeEntities(raw.replace(/<[^>]+>/g, ' ')).trim()
  const mediaUrl = normalizeMediaUrl(raw)
  if (!mediaUrl) return null
  return { url: mediaUrl, type: 'mp4' }
}

async function extractStreamtape(service, url) {
  const { response, text } = await service.http.text(url, { referer: 'https://streamtape.com/' })
  const parsed = parseStreamtape(text)
  if (!parsed) throw new Error('Streamtape: no se encontro el enlace de video')
  const pageUrl = response.url || url
  return { ...parsed, headers: { Referer: pageUrl } }
}

// ---------------------------------------------------------------------------
// Doodstream
// ---------------------------------------------------------------------------

function randomString(length) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  const bytes = crypto.randomBytes(length)
  let out = ''
  for (let index = 0; index < length; index += 1) out += alphabet[bytes[index] % alphabet.length]
  return out
}

function parseDoodstream(html) {
  const text = String(html)
  const pass = /\/pass_md5\/[^'"\s<>]+/.exec(text)
  const token = /[?&]token=([A-Za-z0-9]+)/.exec(text) ||
    /token["']?\s*[:=]\s*["']([A-Za-z0-9]+)["']/i.exec(text)
  if (!pass || !token) return null
  return { pass: pass[0], token: token[1] }
}

async function extractDoodstream(service, url) {
  const { response, text } = await service.http.text(url, { referer: new URL(url).origin + '/' })
  const pageUrl = response.url || url
  const parsed = parseDoodstream(text)
  if (parsed) {
    const passUrl = new URL(parsed.pass, pageUrl).toString()
    const { text: passText } = await service.http.text(passUrl, { referer: pageUrl })
    const base = passText.trim()
    if (/^https?:\/\//i.test(base)) {
      const mediaUrl = `${base}${randomString(10)}?token=${parsed.token}&expiry=${Date.now()}`
      return { url: mediaUrl, type: 'mp4', headers: { Referer: pageUrl } }
    }
  }

  const found = findMediaUrls(text)
  if (found.length) return { url: found[0], type: typeForUrl(found[0]), headers: { Referer: pageUrl } }
  throw new Error('Doodstream: no se encontro el enlace de video')
}

// ---------------------------------------------------------------------------
// LuluStream / Hexupload y hosts genericos
// ---------------------------------------------------------------------------

function unpackPacker(payload, base, count, keywords) {
  const encode = (value) => {
    let number = Number(value)
    let out = ''
    while (true) {
      const remainder = number % base
      out = (remainder > 35 ? String.fromCharCode(remainder + 29) : remainder.toString(36)) + out
      number = Math.floor(number / base)
      if (number === 0) break
    }
    return out
  }

  const dictionary = {}
  for (let index = 0; index < count; index += 1) {
    const key = encode(index)
    dictionary[key] = keywords[index] !== undefined && keywords[index] !== '' ? keywords[index] : key
  }

  return String(payload).replace(/\b\w+\b/g, (word) => (
    dictionary[word] !== undefined ? dictionary[word] : word
  ))
}

function unpackAll(html) {
  const text = String(html)
  const results = []
  const marker = /eval\(function\(p,a,c,k,e,[a-z]\)/g
  let match
  while ((match = marker.exec(text)) !== null) {
    const chunk = text.slice(match.index, match.index + 400000)
    const args = /\}\('([\s\S]*?)',(\d+),(\d+),'([\s\S]*?)'\.split\('\|'\)/.exec(chunk)
    if (!args) continue
    try {
      results.push(unpackPacker(args[1], Number(args[2]), Number(args[3]), args[4].split('|')))
    } catch {
      // Si el packer no se puede descomprimir, seguimos con el HTML original.
    }
  }
  return results
}

function findMediaUrls(html) {
  const text = String(html).replace(/\\\//g, '/')
  const found = []
  const absolute = /(https?:\/\/[^\s"'<>\\]+?\.(?:m3u8|mp4)(?:\?[^\s"'<>\\]*)?)/gi
  for (const match of text.matchAll(absolute)) {
    const mediaUrl = normalizeMediaUrl(match[1])
    if (mediaUrl) found.push(mediaUrl)
  }
  const protocolRelative = /(?:^|["'(=\s])(\/\/[^\s"'<>\\]+?\.(?:m3u8|mp4)(?:\?[^\s"'<>\\]*)?)/gi
  for (const match of text.matchAll(protocolRelative)) {
    const mediaUrl = normalizeMediaUrl(match[1])
    if (mediaUrl) found.push(mediaUrl)
  }
  return [...new Set(found)]
}

function parseSourcesJson(html) {
  const text = String(html)
  const block = /["']?sources["']?\s*:\s*\[([\s\S]*?)\]/i.exec(text)
  const scope = block ? block[1] : text
  const file = /["']?(?:file|src|url)["']?\s*:\s*["']([^"']+)["']/i.exec(scope)
  if (!file) return null
  const mediaUrl = normalizeMediaUrl(file[1])
  if (!mediaUrl) return null
  return { url: mediaUrl, type: typeForUrl(mediaUrl) }
}

async function extractGeneric(service, url, referer) {
  const { response, text } = await service.http.text(url, { referer })
  const pageUrl = response.url || url
  const direct = findMediaUrls(text)
  if (direct.length) return { url: direct[0], type: typeForUrl(direct[0]), headers: { Referer: pageUrl } }

  for (const unpacked of unpackAll(text)) {
    const found = findMediaUrls(unpacked)
    if (found.length) return { url: found[0], type: typeForUrl(found[0]), headers: { Referer: pageUrl } }
  }

  const sources = parseSourcesJson(text)
  if (sources) return { ...sources, headers: { Referer: pageUrl } }

  throw new Error('No se encontro un enlace de video en la pagina')
}

// ---------------------------------------------------------------------------
// FileMoon (captcha + attest + PoW + playback cifrado)
// ---------------------------------------------------------------------------

function leadingZeroBits(buffer) {
  let bits = 0
  for (const byte of buffer) {
    if (byte === 0) {
      bits += 8
      continue
    }
    bits += Math.clz32(byte) - 24
    break
  }
  return bits
}

// FileMoon usa un hash propio (no SHA-256) para el proof of work. Es una
// variante con estado de 512 palabras y dos rondas de mezcla.
const FILEMOON_LANES = 512
const FILEMOON_MASK = FILEMOON_LANES - 1
const FILEMOON_ROUNDS = 2
const FILEMOON_MIX_A = 2654435761
const FILEMOON_MIX_B = 2246822519

function rotl32(value, bits) {
  return ((value << bits) | (value >>> (32 - bits))) >>> 0
}

function imul32(left, right) {
  return Math.imul(left, right) >>> 0
}

function filemoonMix(state) {
  state[0] = (state[0] + state[1]) >>> 0
  state[3] = rotl32(state[3] ^ state[0], 16)
  state[2] = (state[2] + state[3]) >>> 0
  state[1] = rotl32(state[1] ^ state[2], 12)
  state[0] = (state[0] + state[1]) >>> 0
  state[3] = rotl32(state[3] ^ state[0], 8)
  state[2] = (state[2] + state[3]) >>> 0
  state[1] = rotl32(state[1] ^ state[2], 7)
}

function filemoonHash(bytes) {
  const state = new Uint32Array([1779033703, 3144134277, 1013904242, 2773480762])

  for (const byte of bytes) {
    state[0] = (state[0] + byte) >>> 0
    state[0] = rotl32(state[0], 7)
    filemoonMix(state)
  }

  for (let index = 0; index < 8; index += 1) filemoonMix(state)

  const lanes = new Uint32Array(FILEMOON_LANES)
  for (let index = 0; index < FILEMOON_LANES; index += 1) {
    filemoonMix(state)
    lanes[index] = (state[0] ^ state[2]) >>> 0
  }

  for (let round = 0; round < FILEMOON_ROUNDS; round += 1) {
    for (let index = 0; index < FILEMOON_LANES; index += 1) {
      const target = lanes[index] & FILEMOON_MASK
      let value = (lanes[index] + lanes[target]) >>> 0
      value = rotl32(value, 13)
      value = (value ^ imul32(lanes[(index + 1) & FILEMOON_MASK], FILEMOON_MIX_A)) >>> 0
      lanes[index] = value
      state[0] = (state[0] ^ value) >>> 0
      filemoonMix(state)
    }
  }

  const output = new Uint32Array(8)
  const chunk = FILEMOON_LANES / 8
  for (let index = 0; index < 8; index += 1) {
    filemoonMix(state)
    let value = state[0]
    const base = index * chunk
    for (let offset = 0; offset < chunk; offset += 1) {
      const lane = lanes[base + offset]
      value = (value + lane) >>> 0
      value = rotl32(value, 5)
      value = (value ^ imul32(lane, FILEMOON_MIX_B)) >>> 0
    }
    output[index] = (value ^ state[2]) >>> 0
  }

  return output
}

function leadingZeroBitsWords(words) {
  let bits = 0
  for (const word of words) {
    if (word === 0) {
      bits += 32
      continue
    }
    return bits + Math.clz32(word)
  }
  return bits
}

function solvePow(nonce, difficulty, timeoutMs = 20000) {
  const target = Number(difficulty)
  if (!Number.isFinite(target) || target <= 0) return '0'
  const prefix = `${nonce}:`
  const startedAt = Date.now()
  let solution = 0
  while (Date.now() - startedAt < timeoutMs) {
    for (let index = 0; index < 1024; index += 1, solution += 1) {
      const digest = filemoonHash(Buffer.from(`${prefix}${solution}`, 'utf8'))
      if (leadingZeroBitsWords(digest) >= target) return String(solution)
    }
  }
  return null
}

function filemoonClient(userAgent) {
  const randomHash = () => crypto.randomBytes(32).toString('base64url')
  return {
    user_agent: userAgent,
    architecture: 'x86',
    bitness: '64',
    platform: 'Windows',
    platform_version: '10.0.0',
    model: '',
    ua_full_version: '131.0.0.0',
    brand_full_versions: [{ brand: 'Chromium', version: '131.0.0.0' }],
    pixel_ratio: 1,
    screen_width: 1920,
    screen_height: 1080,
    color_depth: 24,
    languages: ['es', 'es-ES'],
    timezone: 'Europe/Madrid',
    hardware_concurrency: 8,
    device_memory: 8,
    touch_points: 0,
    webgl_vendor: 'Google Inc.',
    webgl_renderer: 'ANGLE (Google, Vulkan 1.3.0)',
    canvas_hash: randomHash(),
    audio_hash: randomHash(),
    webgl_params_hash: randomHash(),
    fonts_hash: randomHash(),
    codecs_hash: randomHash(),
    media_devices: '',
    pointer_type: 'fine,hover',
    extra: { vendor: 'Google Inc.', appVersion: userAgent }
  }
}

function filemoonKey(playback) {
  const parts = Array.isArray(playback.key_parts) ? playback.key_parts.filter((part) => typeof part === 'string' && part) : []
  const version = Number(playback.version)
  let selected = parts
  if (Number.isInteger(version) && version >= 1 && version <= 20) {
    const left = version
    const right = 31 - version
    if (left >= 1 && left <= parts.length && right >= 1 && right <= parts.length) {
      selected = [parts[left - 1], parts[right - 1]]
    }
  }
  return Buffer.concat(selected.map((part) => Buffer.from(part, 'base64')))
}

function decryptFilemoonPlayback(playback) {
  if (!playback || !playback.payload || !playback.iv) throw new Error('FileMoon: payload cifrado invalido')
  const key = filemoonKey(playback)
  const iv = Buffer.from(playback.iv, 'base64')
  const payload = Buffer.from(playback.payload, 'base64')
  if (payload.length <= 16) throw new Error('FileMoon: payload demasiado corto')
  const ciphertext = payload.subarray(0, payload.length - 16)
  const tag = payload.subarray(payload.length - 16)
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(tag)
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
  return JSON.parse(plaintext)
}

function pickFilemoonSource(sources) {
  const list = Array.isArray(sources) ? sources.filter((source) => source && source.url) : []
  if (!list.length) return null
  const score = (source) => {
    const height = Number(source.height) || 0
    const bitrate = Number(source.bitrate_kbps) || 0
    return height * 1000 + bitrate
  }
  return list.slice().sort((left, right) => score(right) - score(left))[0]
}

async function extractFilemoon(service, url, referer) {
  const embed = new URL(url)
  const code = (/\/(?:e|d|embed)\/([A-Za-z0-9]+)/.exec(embed.pathname) || [])[1]
  if (!code) throw new Error('FileMoon: codigo de video no encontrado')

  const katanimeUrl = referer && /^https?:\/\//i.test(referer) ? referer : 'https://katanime.net/'
  const katanimeOrigin = new URL(katanimeUrl).origin
  const detailsHeaders = {
    'X-Embed-Origin': katanimeOrigin,
    'X-Embed-Referer': `${katanimeOrigin}/`,
    'X-Embed-Parent': katanimeUrl,
    Origin: embed.origin
  }

  const session = new HttpClient({
    userAgent: service.userAgent,
    language: service.language,
    timeoutMs: Math.min(service.timeoutMs, 12000),
    retries: 0,
    logger: service.logger
  })

  const detailsUrl = `${embed.origin}/api/videos/${code}/embed/details`
  const detailsResponse = await session.request(detailsUrl, {
    headers: { Accept: 'application/json', ...detailsHeaders },
    referer: url
  })
  const detailsText = await detailsResponse.text()
  if (!detailsResponse.ok) throw new Error(`FileMoon details ${detailsResponse.status}: ${detailsText.slice(0, 120)}`)
  let details
  try {
    details = JSON.parse(detailsText)
  } catch {
    throw new Error('FileMoon: details no devolvio JSON')
  }
  const frameUrl = normalizeMediaUrl(details.embed_frame_url)
  if (!frameUrl) throw new Error('FileMoon: no se obtuvo embed_frame_url')

  const frame = new URL(frameUrl)
  const frameBase = frame.origin
  const frameHeaders = {
    'X-Embed-Origin': embed.origin,
    'X-Embed-Referer': `${embed.origin}/`,
    'X-Embed-Parent': url,
    Origin: frameBase
  }

  const postJson = async (target, body, extraHeaders = {}) => {
    const response = await session.request(target, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...frameHeaders,
        ...extraHeaders
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      referer: frameUrl
    })
    const text = await response.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      // Se maneja abajo con el status.
    }
    if (!response.ok) {
      const message = json && json.error ? json.error : text.slice(0, 160)
      throw new Error(`FileMoon ${new URL(target).pathname} ${response.status}: ${message}`)
    }
    return json || {}
  }

  const challenge = await postJson(`${frameBase}/api/videos/access/challenge`)
  if (!challenge.nonce || !challenge.challenge_id) throw new Error('FileMoon: challenge invalido')

  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const publicJwk = { ...publicKey.export({ format: 'jwk' }), ext: true, key_ops: ['verify'] }
  const signature = crypto.sign('sha256', Buffer.from(challenge.nonce, 'utf8'), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363'
  }).toString('base64url')

  const attest = await postJson(`${frameBase}/api/videos/access/attest`, {
    viewer_id: '',
    device_id: '',
    challenge_id: challenge.challenge_id,
    nonce: challenge.nonce,
    signature,
    public_key: publicJwk,
    client: filemoonClient(service.userAgent),
    storage: {},
    attributes: { entropy: 'high' }
  })
  if (!attest.token) throw new Error('FileMoon: attest no devolvio token')

  const fingerprint = {
    token: attest.token,
    viewer_id: attest.viewer_id || '',
    device_id: attest.device_id || '',
    confidence: attest.confidence
  }

  const captcha = await postJson(`${frameBase}/api/videos/${code}/embed/captcha`, { fingerprint })
  if (!captcha.pow_token || !captcha.pow_nonce) throw new Error('FileMoon: captcha invalido')

  const solution = solvePow(captcha.pow_nonce, captcha.pow_difficulty)
  if (solution === null) throw new Error('FileMoon: no se pudo resolver el PoW')

  const verified = await postJson(`${frameBase}/api/videos/${code}/embed/captcha/verify`, {
    pow_token: captcha.pow_token,
    solution,
    fingerprint
  })
  if (!verified.token) throw new Error('FileMoon: captcha no verificado')

  const playback = await postJson(`${frameBase}/api/videos/${code}/embed/playback`, { fingerprint }, {
    'X-Captcha-Token': verified.token
  })
  if (!playback.playback) throw new Error('FileMoon: playback vacio')

  const config = decryptFilemoonPlayback(playback.playback)
  const source = pickFilemoonSource(config.sources)
  if (!source) throw new Error('FileMoon: sin fuentes reproducibles')

  const mediaUrl = normalizeMediaUrl(source.url)
  if (!mediaUrl) throw new Error('FileMoon: fuente invalida')

  return {
    url: mediaUrl,
    type: typeForUrl(mediaUrl),
    headers: { Referer: frameUrl, Origin: frameBase },
    name: source.label || 'video.mp4'
  }
}

// ---------------------------------------------------------------------------
// AnimeYT
// ---------------------------------------------------------------------------

function parseAnimeYtHtml(html) {
  const text = String(html)
  // Buscar el src del player en iframes o scripts
  const iframeMatch = /<iframe[^>]*src=["']([^"']+)["'][^>]*>/i.exec(text)
  if (iframeMatch) {
    const url = normalizeMediaUrl(iframeMatch[1])
    if (url) return { url, type: typeForUrl(url) }
  }
  // Buscar fuentes directas en scripts embebidos
  const mediaMatch = /["'](https?:\/\/[^"']+\.(?:mp4|m3u8)(?:\?[^"']*)?)["']/i.exec(text)
  if (mediaMatch) {
    const url = normalizeMediaUrl(mediaMatch[1])
    if (url) return { url, type: typeForUrl(url) }
  }
  // Buscar en el objeto sources o player config
  const sourcesMatch = /["']?sources["']?\s*:\s*\[([\s\S]*?)\]/i.exec(text)
  if (sourcesMatch) {
    const found = parseSourcesJson(text)
    if (found) return found
  }
  return null
}

async function extractAnimeYt(service, url, referer) {
  const { response, text } = await service.http.text(url, { referer })
  const parsed = parseAnimeYtHtml(text)
  if (!parsed) throw new Error('AnimeYT: no se encontro el enlace de video')

  const pageUrl = response.url || url
  return {
    ...parsed,
    headers: { Referer: pageUrl, Origin: new URL(pageUrl).origin }
  }
}

// ---------------------------------------------------------------------------
// Servicio
// ---------------------------------------------------------------------------

const EXTRACTORS = {
  voe: extractVoe,
  filemoon: extractFilemoon,
  mp4upload: extractMp4Upload,
  streamtape: extractStreamtape,
  lulustream: extractGeneric,
  hexupload: extractGeneric,
  doodstream: extractDoodstream,
  mediafire: extractMediafire,
  animeyt: extractAnimeYt
}

class ExtractorService {
  constructor({ config, http, cache, logger }) {
    this.config = config
    this.http = http
    this.cache = cache
    this.logger = logger
    this.timeoutMs = Number(config.requestTimeoutMs) || 15000
    this.userAgent = config.katanime?.userAgent || DEFAULT_UA
    this.language = config.language || 'es-ES,es;q=0.9'
    if (!this.http) {
      this.http = new HttpClient({
        userAgent: this.userAgent,
        language: this.language,
        timeoutMs: Math.min(this.timeoutMs, 12000),
        retries: 0,
        logger: this.logger
      })
    }
  }

  async extract({ host, url, referer }) {
    const canonical = HOST_ALIASES[host] || host || 'external'
    const key = `extractor:${canonical}:${hash(url)}`
    return this.cache.wrap(key, 10 * 60 * 1000, async () => {
      const extractor = EXTRACTORS[canonical] || extractGeneric
      const result = await withTimeout(
        extractor(this, url, referer),
        Math.min(Math.max(this.timeoutMs, 8000), 20000),
        `Tiempo de espera agotado extrayendo ${hostLabel(canonical)}`
      )
      if (!result || !result.url) throw new Error('Sin enlace de video')
      return { ...result, host: canonical, label: hostLabel(canonical) }
    })
  }
}

module.exports = {
  ExtractorService,
  HOST_LABELS,
  decodeVoeConfig,
  decryptFilemoonPlayback,
  detectHost,
  extractFilemoon,
  extractGeneric,
  filemoonHash,
  filemoonKey,
  findMediaUrls,
  hostLabel,
  leadingZeroBits,
  leadingZeroBitsWords,
  parseDoodstream,
  parseMediafire,
  parseMp4Upload,
  parseSourcesJson,
  parseStreamtape,
  parseVoeConfigFromHtml,
  pickFilemoonSource,
  solvePow,
  typeForUrl,
  unpackAll,
  unpackPacker
}
