'use strict'

const {
  decodeEntities,
  extractSeasonInfo,
  hash,
  normalizeTitle,
  stripTags,
  titleSimilarity
} = require('./util')

const DEFAULT_BASE = 'https://animeyt.cc'
const MYTSUMI_BASE = 'https://mytsumi.com'
const EPISODES_PER_BLOCK = 50
const MAX_EPISODE_BLOCKS = 12

function attrValue(attrs, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(attrs) ||
    new RegExp(`\\b${name}\\s*=\\s*'([^']*)'`, 'i').exec(attrs)
  return match ? decodeEntities(match[1]).trim() : null
}

function absoluteUrl(value, base = DEFAULT_BASE) {
  if (!value) return null
  let text = decodeEntities(String(value)).trim().replace(/\\\//g, '/')
  if (!text || text === 'about:blank' || /^data:/i.test(text) || /^javascript:/i.test(text)) return null
  if (text.startsWith('//')) text = `https:${text}`
  try {
    const url = new URL(text, base)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.toString()
  } catch {
    return null
  }
}

function isAssetUrl(url) {
  return /wp-content|wp-includes|googletagmanager|google-analytics|gstatic|fonts\.|challenges\.cloudflare|cdn\.jsdelivr|cdn\.plyr|gravatar\.com/i.test(url) ||
    /\.(?:jpg|jpeg|png|webp|gif|css|js|svg|ico|woff2?|ttf)(?:[?#]|$)/i.test(url)
}

const PLAYER_HOST_RE = /(?:^|\.)(?:streamtape\.(?:com|to|net)|burstcloud\.co|yourupload\.com|ok\.ru|mega\.nz|fembed\.com|drive\.google\.com|bysesukior\.com|bysetayico\.com|peeplayer\.com|abyssplayer\.com|animeyt2?\.es|voe\.sx|mp4upload\.com|lulustream\.com|luluvdo\.com|hexupload\.net|hexload\.com|doodstream\.com|dsvplay\.com|mediafire\.com)$/i

function isPlayerHost(url) {
  try {
    return PLAYER_HOST_RE.test(new URL(url).hostname.toLowerCase())
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------

function parseSearchResults(json) {
  const list = Array.isArray(json) ? json : (json && Array.isArray(json.results) ? json.results : [])
  return list
    .map((item) => ({
      id: Number(item.id) || null,
      title: String(item.title || '').trim(),
      titleEnglish: String(item.title_english || '').trim(),
      type: String(item.type || '').trim(),
      status: String(item.status || '').trim(),
      season: String(item.season || '').trim(),
      rating: Number(item.rating) || null,
      url: absoluteUrl(item.url),
      image: absoluteUrl(item.image)
    }))
    .filter((item) => item.id && item.title && item.url)
}

function parseEpisodeCards(html) {
  const text = String(html || '')
  const cards = []
  const seen = new Set()

  const push = (id, url, numero, title) => {
    if (!url) return
    if (!Number.isFinite(numero)) return
    if (seen.has(url)) return
    seen.add(url)
    cards.push({ id: id || null, numero, url, title: title || '' })
  }

  const articleRe = /<article\b[^>]*data-episode-id="(\d+)"[^>]*>([\s\S]*?)<\/article>/gi
  for (const match of text.matchAll(articleRe)) {
    const id = Number(match[1]) || null
    const block = match[2]
    const href = /<a\b[^>]*href="([^"]+)"[^>]*>/i.exec(block)
    const url = absoluteUrl(href && href[1])
    const label = /aria-label="Ver [^"]*?episodio\s*([\d.]+)/i.exec(block)
    const chip = /EP\s*([\d.]+)/i.exec(block)
    const numero = Number((label && label[1]) || (chip && chip[1]))
    const titleMatch = /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(block)
    const title = titleMatch ? decodeEntities(stripTags(titleMatch[1])).replace(/\s+/g, ' ').trim() : ''
    push(id, url, numero, title)
  }

  if (!cards.length) {
    const anchorRe = /<a\b[^>]+href="([^"]+)"[^>]*aria-label="Ver [^"]*?episodio\s*([\d.]+)[^"]*"/gi
    for (const match of text.matchAll(anchorRe)) {
      push(null, absoluteUrl(match[1]), Number(match[2]), '')
    }
  }

  return cards
}

function parsePlayerTabs(html) {
  const text = String(html || '')
  const players = []
  const seen = new Set()

  const tagRe = /<(?:button|a|div)\b([^>]*data-player-url\s*=\s*(?:"[^"]*"|'[^']*')[^>]*)>/gi
  for (const match of text.matchAll(tagRe)) {
    const attrs = match[1]
    const url = absoluteUrl(attrValue(attrs, 'data-player-url'), MYTSUMI_BASE)
    if (!url) continue
    const kind = String(attrValue(attrs, 'data-player-kind') || 'iframe').toLowerCase()
    const label = attrValue(attrs, 'data-player-label') || 'Enlace'
    const title = attrValue(attrs, 'title') || ''
    const qualityMatch = /(\d{3,4}p)/i.exec(`${title} ${label}`)
    const quality = qualityMatch ? qualityMatch[1].toLowerCase() : ''
    if (seen.has(url)) continue
    seen.add(url)
    players.push({ url, kind, label, quality })
  }

  return players
}

function parseEmbeddedPlayers(html) {
  const text = String(html || '')
  const players = []
  const seen = new Set()

  const push = (raw) => {
    const url = absoluteUrl(raw)
    if (!url || isAssetUrl(url)) return
    if (/^https:\/\/animeyt\.cc\/(?:wp-|feed)/i.test(url)) return
    if (seen.has(url)) return
    seen.add(url)
    players.push({
      url,
      kind: /\.(?:mp4|m3u8)(?:[?#]|$)/i.test(url) && !isPlayerHost(url) ? 'video' : 'iframe',
      label: 'Enlace',
      quality: (/(\d{3,4}p)/i.exec(url) || [])[1] || ''
    })
  }

  for (const match of text.matchAll(/<iframe\b[^>]*(?:data-src|src)="([^"]+)"/gi)) {
    push(match[1])
  }
  for (const match of text.matchAll(/data-player-url="([^"]+)"/gi)) {
    push(match[1])
  }

  return players
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

function isMovieResult(result) {
  return /pel[ií]cula|movie|film/i.test(result.type || '')
}

function scoreAnimeResult(result, meta) {
  const wanted = [meta.title, ...(meta.aliases || [])].filter(Boolean)
  const offered = [result.title, result.titleEnglish].filter(Boolean)
  if (!wanted.length || !offered.length) return -1

  let best = 0
  for (const left of wanted) {
    for (const right of offered) {
      best = Math.max(best, titleSimilarity(left, right))
    }
  }
  if (best <= 0) return -1

  const movieResult = isMovieResult(result)
  if (meta.type === 'movie' && !movieResult) return -1
  if (meta.type !== 'movie' && movieResult) return -1
  if (meta.type === 'movie') best += 0.05

  // Cuanto mas especifico sea el titulo que coincide exactamente (p. ej. el arco
  // de una temporada frente al titulo base), mas peso tiene.
  const offeredKeys = offered.map((title) => normalizeTitle(title)).filter(Boolean)
  let exactTokens = 0
  for (const candidateTitle of wanted) {
    const key = normalizeTitle(candidateTitle)
    if (!key) continue
    if (offeredKeys.includes(key)) {
      exactTokens = Math.max(exactTokens, key.split(' ').length)
    }
  }
  if (exactTokens) best += 0.02 * exactTokens

  if (meta.type !== 'movie') {
    const info = extractSeasonInfo(result.title)
    if (meta.season && info.season) {
      best += Number(meta.season) === info.season ? 0.12 : -0.5
    }
    if (info.movie) best -= 0.25
  }

  return best
}

function pickAnimeResult(results, meta, threshold = 0.6) {
  let best = null
  let bestScore = 0
  for (const result of results || []) {
    const score = scoreAnimeResult(result, meta)
    if (score > bestScore) {
      best = result
      bestScore = score
    }
  }
  if (!best || bestScore < threshold) return null
  return { result: best, score: bestScore }
}

// ---------------------------------------------------------------------------
// Cliente
// ---------------------------------------------------------------------------

class AnimeYTClient {
  constructor({ config, http, cache, logger }) {
    this.config = config || {}
    this.http = http
    this.cache = cache
    this.logger = logger
    const base = this.config.animeyt && this.config.animeyt.baseUrl
    this.baseUrl = String(base || DEFAULT_BASE).replace(/\/+$/g, '')
  }

  async search(query) {
    const clean = String(query || '').replace(/\s+/g, ' ').trim()
    if (!clean) return []
    return this.cache.wrap(`animeyt:search:${normalizeTitle(clean)}`, 6 * 60 * 60 * 1000, async () => {
      const url = `${this.baseUrl}/wp-json/aniyt/v1/catalog/search?q=${encodeURIComponent(clean)}`
      const { response, json } = await this.http.json(url, { referer: `${this.baseUrl}/` })
      if (!response.ok) {
        this.logger && this.logger.warn(`[animeyt] busqueda ${response.status} para "${clean}"`)
        return []
      }
      return parseSearchResults(json)
    })
  }

  async listEpisodes(animeId, block = 0) {
    if (!animeId) return []
    return this.cache.wrap(`animeyt:episodes:${animeId}:${block}`, 2 * 60 * 60 * 1000, async () => {
      const url = `${this.baseUrl}/wp-json/aniyt/v1/anime-episode-browser?anime_id=${encodeURIComponent(animeId)}&ep_bloque=${block}&ep_orden=ASC`
      const { response, json } = await this.http.json(url, { referer: `${this.baseUrl}/` })
      if (!response.ok) return []
      return parseEpisodeCards(json && json.html ? json.html : '')
    })
  }

  async findEpisode(animeId, numero) {
    const target = Number(numero)
    if (!Number.isFinite(target)) return null
    const primary = Math.max(0, Math.floor((target - 1) / EPISODES_PER_BLOCK))
    const blocks = [...new Set([primary, primary - 1, primary + 1, 0, 1])]
      .filter((block) => block >= 0 && block < MAX_EPISODE_BLOCKS)
      .slice(0, 5)
    for (const block of blocks) {
      let cards = []
      try {
        cards = await this.listEpisodes(animeId, block)
      } catch (error) {
        this.logger && this.logger.debug(`[animeyt] episodios bloque ${block} de ${animeId}: ${error.message}`)
        continue
      }
      const found = cards.find((card) => Math.abs(card.numero - target) < 0.001)
      if (found) return found
    }
    return null
  }

  async getPlayers(episodeUrl) {
    const url = absoluteUrl(episodeUrl)
    if (!url) return { players: [], episodeUrl: null, via: 'none' }
    return this.cache.wrap(`animeyt:players:${hash(url)}`, 2 * 60 * 60 * 1000, async () => {
      const { response, text } = await this.http.text(url, { referer: `${this.baseUrl}/` })
      if (!response.ok) return { players: [], episodeUrl: url, via: 'http' }

      const container = /mytsumi\.com\/container\.php\?id=([^"'&#\s]+)/i.exec(text)
      if (container) {
        const containerUrl = `${MYTSUMI_BASE}/container.php?id=${encodeURIComponent(container[1])}&open=1&lang=SUB&only=SUB`
        try {
          const result = await this.http.text(containerUrl, { referer: url })
          const tabs = parsePlayerTabs(result.text)
          if (tabs.length) return { players: tabs, episodeUrl: url, via: 'mytsumi' }
        } catch (error) {
          this.logger && this.logger.debug(`[animeyt] contenedor Mytsumi ${container[1]}: ${error.message}`)
        }
      }

      return { players: parseEmbeddedPlayers(text), episodeUrl: url, via: 'embed' }
    })
  }
}

module.exports = {
  AnimeYTClient,
  absoluteUrl,
  isMovieResult,
  isPlayerHost,
  parseEmbeddedPlayers,
  parseEpisodeCards,
  parsePlayerTabs,
  parseSearchResults,
  pickAnimeResult,
  scoreAnimeResult
}
