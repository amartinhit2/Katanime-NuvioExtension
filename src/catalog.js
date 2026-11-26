'use strict'

const {
  parseListingHtml,
  parseSearchHtml
} = require('./katanime')
const { hash, normalizeTitle, titleSimilarity } = require('./util')

const PAGE_SIZE = 21
const LISTING_TTL = 15 * 60 * 1000
const META_TTL = 2 * 60 * 60 * 1000

function isMovieType(value) {
  return /pel[ií]cula|\bmovie\b|\bfilm\b/i.test(String(value || ''))
}

function classifyItemType(item) {
  return isMovieType(item?.type) ? 'movie' : 'series'
}

function catalogIdForSlug(slug) {
  return `katanime:${slug}`
}

function slugFromCatalogId(id) {
  const text = String(id || '')
  if (!text.startsWith('katanime:')) return null
  return text.slice('katanime:'.length).split(':')[0] || null
}

function toPreview(item, type) {
  return {
    id: catalogIdForSlug(item.slug),
    type,
    name: item.title,
    poster: item.poster || undefined,
    posterShape: 'poster',
    year: item.year || undefined,
    releaseInfo: item.year ? String(item.year) : (item.status || undefined)
  }
}

function parseCatalogExtra(rawExtra, searchParams) {
  const extra = {}

  const assign = (key, value) => {
    if (key == null || value == null || value === '') return
    extra[String(key)] = String(value)
  }

  const parseRaw = (raw) => {
    if (!raw) return
    const text = String(raw).trim()
    if (!text) return

    if (text.startsWith('{')) {
      try {
        const parsed = JSON.parse(text)
        if (parsed && typeof parsed === 'object') {
          for (const [key, value] of Object.entries(parsed)) assign(key, value)
          return
        }
      } catch {
        // Si no es JSON valido, se interpreta como pares clave=valor.
      }
    }

    for (const pair of text.split('&')) {
      const separator = pair.indexOf('=')
      if (separator === -1) {
        if (!extra.search) assign('search', safeDecode(pair))
        continue
      }
      assign(pair.slice(0, separator), safeDecode(pair.slice(separator + 1)))
    }
  }

  parseRaw(rawExtra)

  if (searchParams) {
    if (searchParams.has('extra')) parseRaw(searchParams.get('extra'))
    for (const key of ['search', 'skip', 'genre', 'catalog']) {
      if (extra[key] == null) assign(key, searchParams.get(key))
    }
  }

  return extra
}

function safeDecode(value) {
  try {
    return decodeURIComponent(String(value).replace(/\+/g, ' '))
  } catch {
    return String(value)
  }
}

function buildVideos(slug, episodes, animeTitle) {
  const videos = []
  const used = new Set()
  const seenNumbers = new Set()
  let fallbackEpisode = 1

  const nextFreeEpisode = () => {
    while (used.has(fallbackEpisode)) fallbackEpisode += 1
    const value = fallbackEpisode
    fallbackEpisode += 1
    return value
  }

  for (const episode of episodes) {
    if (!episode || episode.numero == null) continue
    const rawNumber = String(episode.numero).trim()
    if (!rawNumber || seenNumbers.has(rawNumber)) continue
    seenNumbers.add(rawNumber)

    const numeric = Number(rawNumber)
    let displayNumber = Number.isInteger(numeric) && numeric > 0 ? numeric : null
    if (displayNumber == null || used.has(displayNumber)) displayNumber = nextFreeEpisode()
    used.add(displayNumber)

    videos.push({
      id: `${catalogIdForSlug(slug)}:1:${rawNumber}`,
      title: `Episodio ${rawNumber}`,
      season: 1,
      episode: displayNumber,
      thumbnail: episode.thumb || undefined,
      overview: animeTitle ? `${animeTitle} · Episodio ${rawNumber}` : undefined
    })
  }

  return videos
}

function buildCatalogMeta({ type, slug, anime, episodes = [] }) {
  const meta = {
    id: catalogIdForSlug(slug),
    type,
    name: anime?.title || slug,
    poster: anime?.poster || anime?.backdrop || undefined,
    background: anime?.backdrop || anime?.poster || undefined,
    description: anime?.description || '',
    year: anime?.year || undefined,
    releaseInfo: anime?.year ? String(anime.year) : undefined,
    genres: Array.isArray(anime?.genres) && anime.genres.length ? anime.genres : ['Anime']
  }

  if (type === 'series') {
    meta.videos = buildVideos(slug, episodes, anime?.title || slug)
    if (meta.videos.length) {
      meta.behaviorHints = { defaultVideoId: meta.videos[0].id }
    }
  }

  return meta
}

class KatanimeCatalog {
  constructor({ config, http, cache, logger, katanime }) {
    this.config = config
    this.http = http
    this.cache = cache
    this.logger = logger
    this.katanime = katanime
    this.baseUrl = config.baseUrl || katanime.baseUrl
  }

  async fetchListing(path) {
    return this.cache.wrap(`catalog:list:${hash(path)}`, LISTING_TTL, async () => {
      const url = `${this.baseUrl}${path}`
      const { response, text } = await this.http.text(url, { referer: `${this.baseUrl}/` })
      if (!response.ok) {
        this.logger.warn(`[catalog] listado ${response.status} en ${url}`)
        return []
      }
      return parseListingHtml(text, this.baseUrl)
    })
  }

  async browse({ type, skip = 0 }) {
    const category = type === 'movie' ? 'pelicula' : 'anime'
    const safeSkip = Math.max(0, Number(skip) || 0)
    const firstPage = Math.floor(safeSkip / PAGE_SIZE) + 1
    const offset = safeSkip % PAGE_SIZE
    const pagesNeeded = Math.ceil((offset + PAGE_SIZE) / PAGE_SIZE)
    const pageNumbers = Array.from({ length: pagesNeeded }, (_, index) => firstPage + index)

    const batches = await Promise.all(
      pageNumbers.map(async (page) => {
        try {
          return await this.fetchListing(`/animes?categoria=${category}&orden=visitas&p=${page}`)
        } catch (error) {
          this.logger.warn(`[catalog] pagina ${page} fallida: ${error.message}`)
          return []
        }
      })
    )

    const items = batches
      .flat()
      .filter((item) => classifyItemType(item) === type)

    return items
      .slice(offset, offset + PAGE_SIZE)
      .map((item) => toPreview(item, type))
  }

  async search({ type, query, skip = 0 }) {
    const cleanQuery = String(query || '').replace(/\s+/g, ' ').trim()
    if (!cleanQuery) return []

    const results = await this.katanime.search(cleanQuery)
    const normalizedQuery = normalizeTitle(cleanQuery)
    const offset = Math.max(0, Number(skip) || 0)

    const scored = results
      .filter((item) => classifyItemType(item) === type)
      .map((item, index) => {
        const title = normalizeTitle(item.title)
        let score = titleSimilarity(cleanQuery, item.title)
        if (title === normalizedQuery) score += 1
        else if (normalizedQuery && title.startsWith(normalizedQuery)) score += 0.5
        else if (normalizedQuery && title.includes(normalizedQuery)) score += 0.25
        return { item, score, index }
      })

    scored.sort((left, right) => right.score - left.score || left.index - right.index)

    return scored
      .slice(offset, offset + PAGE_SIZE)
      .map((entry) => toPreview(entry.item, type))
  }

  async getMeta({ type, slug }) {
    const cleanSlug = String(slug || '').trim()
    if (!cleanSlug) return null

    const key = `catalog:meta:${type}:${cleanSlug}:${this.config.maxEpisodePages}`
    return this.cache.wrap(key, META_TTL, async () => {
      const anime = await this.katanime.probeSlug(cleanSlug)
      if (!anime) return null

      let episodes = []
      if (type === 'series') {
        episodes = await this.katanime.getAllEpisodes(anime.url, {
          maxPages: this.config.maxEpisodePages
        })
      }

      return buildCatalogMeta({ type, slug: cleanSlug, anime, episodes })
    })
  }
}

module.exports = {
  KatanimeCatalog,
  buildCatalogMeta,
  buildVideos,
  catalogIdForSlug,
  classifyItemType,
  isMovieType,
  parseCatalogExtra,
  parseListingHtml,
  parseSearchHtml,
  slugFromCatalogId,
  toPreview
}
