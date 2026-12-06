'use strict'

const crypto = require('crypto')

const NAMED_ENTITIES = {
  amp: '&',
  apos: "'",
  gt: '>',
  lt: '<',
  nbsp: ' ',
  quot: '"',
  ndash: '-',
  mdash: '-',
  hellip: '...',
  lsquo: "'",
  rsquo: "'",
  ldquo: '"',
  rdquo: '"',
  times: 'x'
}

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'of', 'to', 'in', 'no', 'wa', 'ga', 'ni', 'de', 'o', 'e',
  'and', 'y', 'el', 'la', 'los', 'las', 'un', 'una', 'tv'
])

const ROMAN = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8 }

function safeCodePoint(code) {
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return ''
  try {
    return String.fromCodePoint(code)
  } catch {
    return ''
  }
}

function decodeEntities(value) {
  return String(value ?? '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => safeCodePoint(Number(dec)))
    .replace(/&([a-z][a-z0-9]+);/gi, (match, name) => {
      const decoded = NAMED_ENTITIES[name.toLowerCase()]
      return decoded === undefined ? match : decoded
    })
}

function stripTags(value) {
  return String(value ?? '').replace(/<[^>]*>/g, ' ')
}

function stripAccents(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

function ordinal(number) {
  const value = Number(number)
  if (!Number.isFinite(value)) return String(number)
  const abs = Math.abs(value)
  const suffixes = ['th', 'st', 'nd', 'rd']
  const mod100 = abs % 100
  const suffix = suffixes[(mod100 - 20) % 10] || suffixes[mod100] || suffixes[0]
  return `${value}${suffix}`
}

function normalizeTitle(value) {
  let text = stripAccents(stripTags(decodeEntities(value))).toLowerCase()
  text = text.replace(/&/g, ' and ')
  text = text.replace(/[\u2018\u2019'`\u00b4]/g, '')
  text = text.replace(/[^a-z0-9]+/g, ' ')
  return text
    .split(/\s+/)
    .filter(Boolean)
    .filter((word) => !STOP_WORDS.has(word))
    .join(' ')
    .trim()
}

function extractSeasonInfo(value) {
  const raw = decodeEntities(stripTags(String(value ?? ''))).replace(/\s+/g, ' ').trim()
  const lower = stripAccents(raw).toLowerCase()
  let season = null
  let part = null
  let cour = null

  const take = (match, group = 1) => {
    if (!match) return null
    const token = match[group]
    if (/^\d+$/.test(token)) return Number(token)
    return ROMAN[token.toLowerCase()] || null
  }

  const seasonPatterns = [
    /\bseason\s*(\d{1,2})\b/i,
    /\btemporada\s*(\d{1,2})\b/i,
    /\b(\d{1,2})(?:st|nd|rd|th)\s+season\b/i,
    /\bseason\s*(i{1,3}|iv|v|vi{0,2})\b/i,
    /\b(\d{1,2})\s*(?:st|nd|rd|th)?\s*temporada\b/i
  ]
  for (const pattern of seasonPatterns) {
    const match = pattern.exec(lower)
    const parsed = take(match)
    if (parsed) {
      season = parsed
      break
    }
  }

  const partMatch = /\b(?:part|parte)\s*(\d{1,2})\b/i.exec(lower)
  if (partMatch) part = Number(partMatch[1])

  const courMatch = /\b(?:cour|cuarta|cours)\s*(\d{1,2})\b/i.exec(lower) ||
    /\b(\d{1,2})(?:st|nd|rd|th)\s*cour\b/i.exec(lower)
  if (courMatch) cour = Number(courMatch[1])

  const final = /\bfinal\s+season\b|\bshumatsu\b|\bshuumatsu\b|\bkanketsu\b/i.test(lower)
  const movie = /\b(?:movie|film|pelicula|pel[ií]cula)\b/i.test(lower)

  let base = raw
    .replace(/\b(?:the\s+)?final\s+season\b/gi, ' ')
    .replace(/\bseason\s*(?:\d{1,2}|i{1,3}|iv|v|vi{0,2})\b/gi, ' ')
    .replace(/\btemporada\s*\d{1,2}\b/gi, ' ')
    .replace(/\b\d{1,2}(?:st|nd|rd|th)\s+season\b/gi, ' ')
    .replace(/\b(?:part|parte|cour|cours)\s*\d{1,2}\b/gi, ' ')
    .replace(/\b\d{1,2}(?:st|nd|rd|th)\s*cour\b/gi, ' ')
    .replace(/[\s:;,\-\u2013\u2014]+$/g, '')
    .replace(/^[\s:;,\-\u2013\u2014]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()

  if (!base) base = raw

  return { raw, base, season, part, cour, final, movie }
}

function bigramSet(text) {
  const result = new Set()
  for (let index = 0; index < text.length - 1; index += 1) {
    result.add(text.slice(index, index + 2))
  }
  return result
}

function diceCoefficient(left, right) {
  const a = bigramSet(left)
  const b = bigramSet(right)
  if (!a.size || !b.size) return 0
  let shared = 0
  for (const gram of a) {
    if (b.has(gram)) shared += 1
  }
  return (2 * shared) / (a.size + b.size)
}

function titleSimilarity(left, right) {
  const a = normalizeTitle(left)
  const b = normalizeTitle(right)
  if (!a || !b) return 0
  if (a === b) return 1

  const tokensA = new Set(a.split(' '))
  const tokensB = new Set(b.split(' '))
  let shared = 0
  for (const token of tokensA) {
    if (tokensB.has(token)) shared += 1
  }
  const union = new Set([...tokensA, ...tokensB]).size
  const minSize = Math.min(tokensA.size, tokensB.size)
  const maxSize = Math.max(tokensA.size, tokensB.size)
  const jaccard = shared / union
  const ratio = minSize / maxSize
  const dice = diceCoefficient(a, b)

  let containment = 0
  if (shared === minSize && minSize > 0) {
    containment = minSize >= 2 ? 0.68 + 0.3 * ratio : 0.54 + 0.34 * ratio
  }

  return Math.max(jaccard, dice * 0.95, containment)
}

function slugify(value) {
  return stripAccents(decodeEntities(String(value ?? '')))
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[\u2018\u2019'`\u00b4]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
}

function slugVariants(title, season) {
  const info = extractSeasonInfo(title)
  const base = slugify(info.base || title)
  const full = slugify(title)
  const variants = []

  const add = (value) => {
    const slug = slugify(value)
    if (slug && !variants.includes(slug)) variants.push(slug)
  }

  add(full)
  if (full !== base) add(base)

  if (season && Number.isFinite(Number(season))) {
    const number = Number(season)
    if (number === 1) {
      add(`${base}-tv`)
      add(`${base}-1st-season`)
      add(`${base}-season-1`)
    } else {
      add(`${base}-${ordinal(number)}-season`)
      add(`${base}-season-${number}`)
      add(`${base}-temporada-${number}`)
      if (number >= 4) {
        add(`${base}-final-season`)
        add(`${base}-the-final-season`)
      }
    }
  }

  if (info.final) {
    add(`${base}-final-season`)
    add(`${base}-the-final-season`)
  }

  add(base)
  return variants.filter(Boolean)
}

function parseRange(header, size) {
  if (!header || !Number.isFinite(size) || size <= 0) return null
  const match = /^bytes=(.+)$/i.exec(String(header).trim())
  if (!match) return null

  const specs = match[1].split(',').map((value) => value.trim()).filter(Boolean)
  if (specs.length !== 1) return null

  const [startRaw, endRaw] = specs[0].split('-')
  if (startRaw === '') {
    const suffix = Number(endRaw)
    if (!Number.isFinite(suffix) || suffix <= 0) return { unsatisfiable: true }
    return { start: Math.max(0, size - suffix), end: size - 1 }
  }

  const start = Number(startRaw)
  let end = endRaw === '' || endRaw === undefined ? size - 1 : Number(endRaw)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return { unsatisfiable: true }
  if (start < 0 || start >= size || end < start) return { unsatisfiable: true }
  end = Math.min(end, size - 1)
  return { start, end }
}

function base64url(value) {
  return Buffer.from(value)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')
}

function fromBase64url(value) {
  const normalized = String(value).replace(/-/g, '+').replace(/_/g, '/')
  return Buffer.from(normalized, 'base64')
}

function signToken(payload, secret) {
  const body = base64url(JSON.stringify(payload))
  const signature = base64url(crypto.createHmac('sha256', secret).update(body).digest())
  return `${body}.${signature}`
}

function verifyToken(token, secret) {
  const parts = String(token ?? '').split('.')
  if (parts.length !== 2) return null
  const [body, signature] = parts
  if (!body || !signature) return null

  const expected = base64url(crypto.createHmac('sha256', secret).update(body).digest())
  const provided = Buffer.from(signature)
  const wanted = Buffer.from(expected)
  if (provided.length !== wanted.length || !crypto.timingSafeEqual(provided, wanted)) return null

  try {
    const payload = JSON.parse(fromBase64url(body).toString('utf8'))
    if (!payload || typeof payload !== 'object') return null
    if (payload.e && Date.now() > payload.e) return null
    return payload
  } catch {
    return null
  }
}

function isAbortError(error) {
  if (!error) return false
  const name = String(error.name || '')
  const code = String(error.code || '')
  const message = String(error.message || '')
  return name === 'AbortError' ||
    code === 'ABORT_ERR' ||
    code === 'ERR_STREAM_PREMATURE_CLOSE' ||
    /operation was aborted|aborted|premature close/i.test(message)
}

function hash(value) {
  return crypto.createHash('sha1').update(String(value)).digest('hex')
}

function sanitizeHost(host, fallback) {
  const candidate = String(host ?? '').split(',')[0].trim()
  if (/^[a-z0-9.\-:[\]]+$/i.test(candidate)) return candidate
  return fallback
}

function baseUrlFromRequest(req, config) {
  if (config.publicUrl) return String(config.publicUrl).replace(/\/+$/g, '')

  const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim()
  const proto = forwardedProto === 'https' || forwardedProto === 'http'
    ? forwardedProto
    : req.socket && req.socket.encrypted ? 'https' : 'http'

  const fallbackHost = `127.0.0.1:${config.port}`
  const host = sanitizeHost(req.headers['x-forwarded-host'] || req.headers.host, fallbackHost)
  return `${proto}://${host}`
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatBytes(bytes) {
  const value = Number(bytes)
  if (!Number.isFinite(value) || value <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)))
  const amount = value / 1024 ** exponent
  return `${amount >= 10 || exponent === 0 ? amount.toFixed(0) : amount.toFixed(1)} ${units[exponent]}`
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function withTimeout(promise, ms, message = 'Operacion agotada por tiempo') {
  const delay = Number(ms)
  if (!Number.isFinite(delay) || delay <= 0) return Promise.resolve(promise)

  let timer = null
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      const error = new Error(message)
      error.code = 'ETIMEDOUT'
      reject(error)
    }, delay)
  })

  return Promise.race([Promise.resolve(promise), timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

async function mapLimit(items, limit, worker) {
  const list = Array.from(items)
  const results = new Array(list.length)
  let cursor = 0

  const runners = Array.from({ length: Math.max(1, Math.min(limit, list.length || 1)) }, async () => {
    while (cursor < list.length) {
      const index = cursor
      cursor += 1
      results[index] = await worker(list[index], index)
    }
  })

  await Promise.all(runners)
  return results
}

function toInt(value, fallback = null) {
  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) ? parsed : fallback
}

module.exports = {
  base64url,
  baseUrlFromRequest,
  decodeEntities,
  escapeHtml,
  extractSeasonInfo,
  formatBytes,
  fromBase64url,
  hash,
  isAbortError,
  mapLimit,
  normalizeTitle,
  ordinal,
  parseRange,
  sanitizeHost,
  signToken,
  sleep,
  slugVariants,
  slugify,
  stripAccents,
  stripTags,
  titleSimilarity,
  toInt,
  verifyToken,
  withTimeout
}
