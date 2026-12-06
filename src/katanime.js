'use strict'

const crypto = require('crypto')
const {
  decodeEntities,
  hash,
  mapLimit,
  normalizeTitle,
  stripTags
} = require('./util')
const { detectHost } = require('./extractors')

const PLAYER_PASSPHRASE = 'hanabi'

function attr(tag, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag) ||
    new RegExp(`\\b${name}\\s*=\\s*'([^']*)'`, 'i').exec(tag)
  return match ? decodeEntities(match[1]) : null
}

function normalizeMegaUrl(value) {
  if (!value) return null
  const text = decodeEntities(String(value)).replace(/\\\//g, '/').trim()

  const oldStyle = /mega\.nz\/#!([A-Za-z0-9_-]+)!([A-Za-z0-9_-]+)/i.exec(text)
  if (oldStyle) return `https://mega.nz/file/${oldStyle[1]}#${oldStyle[2]}`

  const modern = /https?:\/\/(?:www\.)?mega\.nz\/(?:embed|file)\/([A-Za-z0-9_-]+)(?:#([A-Za-z0-9_-]+))?/i.exec(text)
  if (!modern) return null
  return `https://mega.nz/file/${modern[1]}${modern[2] ? `#${modern[2]}` : ''}`
}

function normalizePlayerUrl(value) {
  if (!value) return null
  const text = decodeEntities(String(value)).replace(/\\\//g, '/').trim()
  if (!text) return null
  if (text.startsWith('//')) return `https:${text}`
  if (!/^https?:\/\//i.test(text)) return null
  try {
    const url = new URL(text)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.toString()
  } catch {
    return null
  }
}

function findPlayerUrl(html, referer) {
  const text = decodeEntities(String(html || '')).replace(/\\\//g, '/')
  const base = referer && /^https?:\/\//i.test(referer) ? referer : 'https://katanime.net/'

  const candidates = []
  for (const match of text.matchAll(/<iframe\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)) {
    candidates.push(match[1])
  }
  for (const match of text.matchAll(/https?:\/\/[^"'\s<>\\]+/gi)) {
    candidates.push(match[0])
  }

  for (const raw of candidates) {
    let url
    try {
      url = new URL(decodeEntities(raw).replace(/\\\//g, '/'), base).toString()
    } catch {
      continue
    }
    const host = detectHost(url)
    if (host !== 'external') return url
  }

  return null
}

function decryptPlayer(payload) {
  const data = typeof payload === 'string' ? JSON.parse(payload) : payload
  if (!data || !data.ct || !data.iv || !data.s) {
    throw new Error('Payload de reproductor incompleto')
  }

  const password = Buffer.from(PLAYER_PASSPHRASE, 'utf8')
  const salt = Buffer.from(String(data.s), 'hex')
  const digest1 = crypto.createHash('md5').update(Buffer.concat([password, salt])).digest()
  const digest2 = crypto.createHash('md5').update(Buffer.concat([digest1, password, salt])).digest()
  const key = Buffer.concat([digest1, digest2])
  const iv = Buffer.from(String(data.iv), 'hex')
  const ciphertext = Buffer.from(String(data.ct), 'base64')

  const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv)
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
  return JSON.parse(plaintext)
}

function extractPlayerPayload(html) {
  const singleQuoted = /\b(?:var|let|const)\s+e\s*=\s*'((?:\\.|[^'\\])*)'/i.exec(html)
  if (singleQuoted) {
    return singleQuoted[1].replace(/\\(['"\\/])/g, '$1')
  }

  const doubleQuoted = /\b(?:var|let|const)\s+e\s*=\s*"((?:\\.|[^"\\])*)"/i.exec(html)
  if (doubleQuoted) {
    return doubleQuoted[1].replace(/\\(['"\\/])/g, '$1')
  }

  return null
}

function parseCardsHtml(html, baseUrl, source = 'listing') {
  const results = []
  const blocks = String(html).split('<div class="_135yj').slice(1)

  const pushResult = (block) => {
    const hrefMatch = /href="((?:https?:\/\/katanime\.net)?\/anime\/[^"]+)"/i.exec(block)
    if (!hrefMatch) return
    let url = hrefMatch[1]
    if (url.startsWith('/')) url = `${baseUrl}${url}`
    url = url.replace(/\/+$/g, '') + '/'

    const altMatch = /<img[^>]*\balt="([^"]*)"/i.exec(block)
    const anchors = [...block.matchAll(/<a[^>]*>([\s\S]*?)<\/a>/gi)]
      .map((match) => decodeEntities(stripTags(match[1])).replace(/\s+/g, ' ').trim())
      .filter((text) => text.length > 1)

    const title = decodeEntities(altMatch ? altMatch[1] : '').trim() ||
      anchors.find((text) => !/^(anime|pel[ií]cula|especial|ova|ona)$/i.test(text)) ||
      ''
    if (!title) return

    const imgTag = /<img\b[^>]*>/i.exec(block)?.[0] || ''
    const rawPoster = imgTag ? (attr(imgTag, 'data-src') || attr(imgTag, 'src')) : null
    const poster = rawPoster && !/\/assets\/default\.(?:gif|webp|png)$/i.test(rawPoster)
      ? rawPoster
      : null

    const typeMatch = /<span class="_2y8kd[^"]*">([^<]+)<\/span>/i.exec(block) ||
      /<span class="[^"]*badge[^"]*">([^<]+)<\/span>/i.exec(block)
    const plain = decodeEntities(stripTags(block)).replace(/\s+/g, ' ')
    const yearBlock = /<div class="_2y8kd">([\s\S]*?)<\/div>/i.exec(block)
    const yearSource = yearBlock ? decodeEntities(stripTags(yearBlock[1])) : plain
    const yearMatch = /\b(19|20)\d{2}\b/.exec(yearSource) || /\b(19|20)\d{2}\b/.exec(plain)
    const statusMatch = /(En\s+emisi[oó]n|Finalizado|Pr[oó]ximamente)/i.exec(`${yearSource} ${plain}`)

    results.push({
      title,
      url,
      slug: url.replace(/\/+$/g, '').split('/').pop(),
      type: typeMatch ? decodeEntities(typeMatch[1]).trim() : '',
      year: yearMatch ? Number(yearMatch[0]) : null,
      poster,
      status: statusMatch ? decodeEntities(statusMatch[1]).replace(/\s+/g, ' ').trim() : '',
      source
    })
  }

  if (blocks.length) {
    for (const block of blocks) pushResult(block)
  } else {
    const anchors = [...String(html).matchAll(/<a[^>]+href="((?:https?:\/\/katanime\.net)?\/anime\/[^"]+)"[^>]*>([\s\S]{0,500}?)<\/a>/gi)]
    for (const match of anchors) {
      pushResult(match[0] + (match[2] || ''))
    }
  }

  const seen = new Set()
  return results.filter((result) => {
    if (seen.has(result.url)) return false
    seen.add(result.url)
    return true
  })
}

function parseSearchHtml(html, baseUrl) {
  return parseCardsHtml(html, baseUrl, 'search')
}

function parseListingHtml(html, baseUrl) {
  return parseCardsHtml(html, baseUrl, 'listing')
}

function parseAnimePage(html, url, baseUrl) {
  const text = String(html)
  const titleMatch = /<h1[^>]*class="[^"]*anime-title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i.exec(text)
  let title = titleMatch ? decodeEntities(stripTags(titleMatch[1])).replace(/\s+/g, ' ').trim() : ''
  if (!title) {
    const fallback = /<title>([^<]+)<\/title>/i.exec(text)
    title = fallback ? decodeEntities(fallback[1]).replace(/\s*[—|-]\s*Katanime\s*$/i, '').trim() : ''
  }

  const altTitles = []
  const altPattern = /<span class="detail-label">\s*T[ií]tulo alterno\s*<\/span>\s*<span class="detail-value">([\s\S]*?)<\/span>/gi
  for (const match of text.matchAll(altPattern)) {
    const value = decodeEntities(stripTags(match[1])).replace(/\s+/g, ' ').trim()
    if (value) altTitles.push(value)
  }

  const badgeType = /<span class="[^"]*badge-type[^"]*">([^<]+)<\/span>/i.exec(text)
  const typeLabel = /<span class="detail-label">\s*Tipo\s*<\/span>\s*<span class="detail-value">([^<]+)<\/span>/i.exec(text)
  const type = badgeType ? decodeEntities(badgeType[1]).trim() : typeLabel ? decodeEntities(typeLabel[1]).trim() : ''

  const badgeStatus = /<span class="[^"]*badge-status[^"]*">([^<]+)<\/span>/i.exec(text)
  const status = badgeStatus ? decodeEntities(badgeStatus[1]).trim() : ''

  const metaText = /<span class="meta-text">([\s\S]*?)<\/span>/i.exec(text)
  const yearSource = metaText ? decodeEntities(stripTags(metaText[1])) : decodeEntities(stripTags(text))
  const yearMatch = /\b(19|20)\d{2}\b/.exec(yearSource)
  const year = yearMatch ? Number(yearMatch[0]) : null

  const episodesMatch = /(\d+)\s*\/\s*(\d+)\s*Cap[ií]tulos/i.exec(text) ||
    /(\d+)\s+Cap[ií]tulos/i.exec(text)

  const ogImage = /<meta\s+property="og:image"\s+content="([^"]*)"/i.exec(text)
  const ogDescription = /<meta\s+property="og:description"\s+content="([^"]*)"/i.exec(text)
  const coverTag = /<div class="hero-cover">[\s\S]{0,400}?<img\b[^>]*>/i.exec(text)?.[0] || ''
  const rawPoster = coverTag ? (attr(coverTag, 'data-src') || attr(coverTag, 'src')) : null
  const poster = rawPoster && !/\/assets\/default\.(?:gif|webp|png)$/i.test(rawPoster) ? rawPoster : null
  const backdrop = ogImage ? decodeEntities(ogImage[1]).trim() : null

  const synopsisMatch = /<p[^>]*class="[^"]*anime-synopsis[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(text)
  const synopsis = synopsisMatch
    ? decodeEntities(stripTags(synopsisMatch[1])).replace(/\s+/g, ' ').trim()
    : ''
  const description = synopsis || (ogDescription ? decodeEntities(ogDescription[1]).trim() : '')

  const genres = []
  for (const match of text.matchAll(/<a[^>]*class="[^"]*genre-tag[^"]*"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const value = decodeEntities(stripTags(match[1])).replace(/\s+/g, ' ').trim()
    if (!value) continue
    if (genres.some((genre) => normalizeTitle(genre) === normalizeTitle(value))) continue
    genres.push(value)
  }

  const ratingMatch = /<span class="detail-label">\s*Puntuaci[oó]n\s*<\/span>\s*<span class="detail-value">([\s\S]*?)<\/span>/i.exec(text)
  const rating = ratingMatch ? decodeEntities(stripTags(ratingMatch[1])).replace(/\s+/g, ' ').trim() : ''

  return {
    title,
    altTitles,
    type,
    status,
    year,
    episodesTotal: episodesMatch ? Number(episodesMatch[2] || episodesMatch[1]) || null : null,
    poster,
    backdrop: backdrop && backdrop !== poster ? backdrop : null,
    description,
    genres,
    rating,
    url: url.replace(/\/+$/g, '') + '/',
    slug: url.replace(/\/+$/g, '').split('/').pop(),
    source: 'anime'
  }
}

function parsePlayersFromEpisodeHtml(html) {
  const players = []
  const seen = new Set()
  const tags = String(html).match(/<a\b[^>]*>/gi) || []

  for (const tag of tags) {
    const encrypted = attr(tag, 'data-player')
    if (!encrypted) continue
    const name = attr(tag, 'data-player-name') || 'Desconocido'
    const key = `${name}:${hash(encrypted)}`
    if (seen.has(key)) continue
    seen.add(key)
    players.push({ name, encrypted })
  }

  if (!players.length) {
    const pattern = /data-player="([^"]+)"[\s\S]{0,120}?data-player-name="([^"]+)"/gi
    for (const match of String(html).matchAll(pattern)) {
      players.push({ name: decodeEntities(match[2]), encrypted: decodeEntities(match[1]) })
    }
  }

  return players
}

function parseEpisodePage(html) {
  const text = String(html)
  const players = parsePlayersFromEpisodeHtml(text)
  const capTitle = /<h1[^>]*class="[^"]*cap_title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i.exec(text)
  const subtitle = /<h2[^>]*class="[^"]*player-subtitle[^"]*"[^>]*>([\s\S]*?)<\/h2>/i.exec(text)
  const directMega = [...text.matchAll(/https?:\/\/(?:www\.)?mega\.nz\/(?:embed|file)\/[A-Za-z0-9_-]+(?:#[A-Za-z0-9_-]+)?/gi)]
    .map((match) => normalizeMegaUrl(match[0]))
    .filter(Boolean)

  return {
    players,
    directMega,
    animeTitle: capTitle ? decodeEntities(stripTags(capTitle[1])).replace(/\s+/g, ' ').trim() : '',
    episodeLabel: subtitle ? decodeEntities(stripTags(subtitle[1])).replace(/\s+/g, ' ').trim() : ''
  }
}

class KatanimeClient {
  constructor({ config, http, cache, logger }) {
    this.config = config
    this.http = http
    this.cache = cache
    this.logger = logger
    this.baseUrl = config.baseUrl
  }

  async getToken(force = false) {
    if (force) this.cache.delete('katanime:token')
    return this.cache.wrap('katanime:token', 10 * 60 * 1000, async () => {
      const { text } = await this.http.text(`${this.baseUrl}/`)
      const match = /name="csrf-token"\s+content="([^"]+)"/i.exec(text)
      if (!match) throw new Error('Katanime no devolvio el token CSRF')
      return match[1]
    })
  }

  async search(query) {
    const key = `katanime:search:${normalizeTitle(query)}`
    return this.cache.wrap(key, 6 * 60 * 60 * 1000, async () => {
      const url = `${this.baseUrl}/buscar?q=${encodeURIComponent(query)}`
      const { response, text } = await this.http.text(url, { referer: `${this.baseUrl}/` })
      if (!response.ok) {
        this.logger.warn(`[katanime] busqueda ${response.status} para "${query}"`)
        return []
      }
      return parseSearchHtml(text, this.baseUrl)
    })
  }

  async probeSlug(slug) {
    if (!slug) return null
    return this.cache.wrap(`katanime:slug:${slug}`, 6 * 60 * 60 * 1000, async () => {
      const url = `${this.baseUrl}/anime/${encodeURIComponent(slug)}/`
      const { response, text } = await this.http.text(url, { referer: `${this.baseUrl}/` })
      if (response.status !== 200) return null
      const parsed = parseAnimePage(text, url, this.baseUrl)
      if (!parsed.title) return null
      return { ...parsed, source: 'slug' }
    })
  }

  async getEpisodesPage(animeUrl, pageNumber = 1) {
    const url = `${String(animeUrl).replace(/\/+$/g, '')}/eps`
    const key = `katanime:eps:${hash(url)}:${pageNumber}`
    return this.cache.wrap(key, 2 * 60 * 60 * 1000, async () => {
      const token = await this.getToken()
      const request = async (csrf) => this.http.postForm(url, { _token: csrf, pagina: String(pageNumber) }, {
        referer: animeUrl,
        headers: { Referer: animeUrl }
      })

      let response = await request(token)
      if (response.status === 419) {
        this.logger.warn('[katanime] token caducado, renovando')
        const refreshed = await this.getToken(true)
        response = await request(refreshed)
      }

      const text = await response.text()
      if (!response.ok) {
        throw new Error(`Katanime /eps respondio ${response.status}: ${text.slice(0, 120)}`)
      }

      let json
      try {
        json = JSON.parse(text)
      } catch {
        throw new Error(`Katanime /eps no devolvio JSON: ${text.slice(0, 120).replace(/\s+/g, ' ')}`)
      }

      const payload = json.ep || json
      return {
        total: Number(payload.total) || 0,
        lastPage: Number(payload.last_page) || 1,
        perPage: Number(payload.per_page) || 25,
        data: Array.isArray(payload.data) ? payload.data : []
      }
    })
  }

  async getAllEpisodes(animeUrl, { maxPages = 60 } = {}) {
    const normalizedUrl = String(animeUrl).replace(/\/+$/g, '') + '/'
    const pageLimit = Math.max(1, Number(maxPages) || 1)
    const key = `katanime:all-eps:${hash(normalizedUrl)}:${pageLimit}`
    return this.cache.wrap(key, 2 * 60 * 60 * 1000, async () => {
      const first = await this.getEpisodesPage(normalizedUrl, 1)
      const lastPage = Math.min(Number(first.lastPage) || 1, pageLimit)
      const pages = [first]

      if (lastPage > 1) {
        const pageNumbers = Array.from({ length: lastPage - 1 }, (_, index) => index + 2)
        const rest = await mapLimit(pageNumbers, 3, async (page) => {
          try {
            return await this.getEpisodesPage(normalizedUrl, page)
          } catch (error) {
            this.logger.warn(`[katanime] pagina de episodios ${page} fallida para ${normalizedUrl}: ${error.message}`)
            return { data: [] }
          }
        })
        pages.push(...rest)
      }

      const seen = new Set()
      const episodes = []
      for (const page of pages) {
        for (const item of page.data) {
          if (!item || item.numero == null) continue
          const dedupeKey = item.url || `${item.numero}`
          if (seen.has(dedupeKey)) continue
          seen.add(dedupeKey)
          episodes.push(item)
        }
      }

      return episodes.sort((left, right) => {
        const a = Number(left.numero)
        const b = Number(right.numero)
        if (!Number.isFinite(a) || !Number.isFinite(b)) return String(left.numero).localeCompare(String(right.numero))
        return a - b
      })
    })
  }

  async getEpisodeInfo(animeUrl) {
    return this.getEpisodesPage(animeUrl, 1)
  }

  async findEpisodeByNumber(animeUrl, numero) {
    const target = String(numero)
    const info = await this.getEpisodeInfo(animeUrl)
    const pageSize = info.data.length || 25
    const estimated = Math.max(1, Math.ceil(Number(numero) / pageSize) || 1)
    const pages = [...new Set([estimated, estimated - 1, estimated + 1, 1])]
      .filter((page) => page >= 1)
      .slice(0, 4)

    for (const page of pages) {
      const data = page === 1 ? info : await this.getEpisodesPage(animeUrl, page)
      const found = data.data.find((episode) => String(episode.numero) === target)
      if (found && found.url) return found
    }

    return null
  }

  async getEpisodePageByUrl(url, animeUrl = this.baseUrl) {
    if (!url) return null
    const normalizedUrl = String(url).replace(/\/+$/g, '') + '/'
    return this.cache.wrap(`katanime:episode-url:${hash(normalizedUrl)}`, 2 * 60 * 60 * 1000, async () => {
      const { response, text } = await this.http.text(normalizedUrl, { referer: animeUrl })
      if (response.status !== 200) return null
      const parsed = parseEpisodePage(text)
      if (!parsed.players.length && !parsed.directMega.length) return null
      return { ...parsed, url: normalizedUrl }
    })
  }

  async getEpisodePage(slug, numero) {
    const safeNumber = String(numero).replace(/[^0-9.]/g, '')
    if (!safeNumber || !slug) return null
    const url = `${this.baseUrl}/capitulo/${encodeURIComponent(slug)}-${safeNumber}/`
    const key = `katanime:episode:${slug}:${safeNumber}`
    return this.cache.wrap(key, 2 * 60 * 60 * 1000, async () => {
      const page = await this.getEpisodePageByUrl(url, `${this.baseUrl}/anime/${encodeURIComponent(slug)}/`)
      return page
    })
  }

  async resolvePlayerLink(encrypted, referer, name) {
    const direct = normalizePlayerUrl(encrypted)
    if (direct) return { url: direct, host: detectHost(direct, name) }

    return this.cache.wrap(`katanime:player:${hash(`${encrypted}:${name || ''}`)}`, 6 * 60 * 60 * 1000, async () => {
      const url = `${this.baseUrl}/reproductor?url=${encodeURIComponent(encrypted)}`
      const { response, text } = await this.http.text(url, { referer })
      if (!response.ok) throw new Error(`Reproductor respondio ${response.status}`)

      const payload = extractPlayerPayload(text)
      if (payload) {
        const decrypted = decryptPlayer(payload)
        const candidate = typeof decrypted === 'string'
          ? decrypted
          : decrypted?.url || decrypted?.link || decrypted?.file || decrypted?.source || ''
        const playerUrl = normalizePlayerUrl(candidate)
        if (playerUrl) return { url: playerUrl, host: detectHost(playerUrl, name) }
      }

      const inline = findPlayerUrl(text, referer)
      if (inline) return { url: inline, host: detectHost(inline, name) }

      throw new Error('El reproductor no devolvio un enlace compatible')
    })
  }
}

module.exports = {
  KatanimeClient,
  decryptPlayer,
  extractPlayerPayload,
  findPlayerUrl,
  normalizeMegaUrl,
  normalizePlayerUrl,
  parseAnimePage,
  parseCardsHtml,
  parseEpisodePage,
  parseListingHtml,
  parsePlayersFromEpisodeHtml,
  parseSearchHtml
}
