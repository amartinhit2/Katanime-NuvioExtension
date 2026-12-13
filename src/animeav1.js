'use strict'

const {
  decodeEntities,
  extractSeasonInfo,
  hash,
  normalizeTitle,
  stripTags,
  titleSimilarity,
  mapLimit,
  sleep
} = require('./util')

const DEFAULT_BASE = 'https://animeav1.com'
const CATALOG_PER_PAGE = 20

function absoluteUrl(value, base = DEFAULT_BASE) {
  if (!value) return null
  let text = decodeEntities(String(value)).trim()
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

const PLAYER_HOST_RE = /(?:^|\.)(?:zilla-networks\.com|uns\.bio|voe\.sx|byselapuix\.com|byse\w*\.com|mp4upload\.com|mega\.nz|1fichier\.com|fembed\.com|drive\.google\.com|ok\.ru|lulustream\.com|luluvdo\.com|streamtape\.(?:com|to|net)|burstcloud\.co|yourupload\.com|hexupload\.net|hexload\.com|doodstream\.com|dsvplay\.com|mediafire\.com)$/i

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

function parseCatalog(json) {
  const nodes = json?.nodes
  if (!nodes) return { results: [], total: 0 }
  
  // Find the data node with results
  const dataNode = nodes.find(n => n?.data && Array.isArray(n.data) && n.data.length >= 3)
  if (!dataNode) return { results: [], total: 0 }
  
  const data = dataNode.data
  const resultsRef = data[0]?.results
  const total = data[0]?.total || 0
  const itemIndices = Array.isArray(data[1]) ? data[1] : []
  
  const items = []
  
  // Build string refs from all string values in data[3+]
  const stringRefs = {}
  for (let i = 3; i < data.length; i++) {
    const val = data[i]
    if (typeof val === 'string' || typeof val === 'number') {
      stringRefs[i] = val
    }
  }
  
  // Also collect objects that might be categories
  const objectRefs = {}
  for (let i = 3; i < data.length; i++) {
    const val = data[i]
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      objectRefs[i] = val
    }
  }
  
  const resolveRef = (ref) => {
    if (typeof ref === 'number') {
      return stringRefs[ref] ?? objectRefs[ref]
    }
    return ref
  }
  
  // Parse ALL items from the page (not just the one at resultsRef)
  // resultsRef is an index into itemIndices indicating which item is "selected" in the UI
  // For catalog/search, we want all items on this page
  for (const idx of itemIndices) {
    const itemObj = data[idx]
    if (!itemObj || typeof itemObj !== 'object') continue
    
    const title = resolveRef(itemObj.title)
    const slug = resolveRef(itemObj.slug)
    const synopsis = resolveRef(itemObj.synopsis)
    const poster = resolveRef(itemObj.poster)
    const category = resolveRef(itemObj.category)
    const categoryId = itemObj.categoryId
    
    if (title && slug) {
      items.push({
        id: itemObj.id,
        title: decodeEntities(String(title)).trim(),
        slug: String(slug).trim(),
        synopsis: synopsis ? decodeEntities(String(synopsis)).trim() : '',
        poster: absoluteUrl(poster),
        category: category?.slug || category?.name || '',
        categoryId,
        url: `${DEFAULT_BASE}/media/${slug}/`
      })
    }
  }
  
  return { results: items, total }
}

function parseAnime(json) {
  const nodes = json?.nodes
  if (!nodes) return null
  
  // Find the media data node - look for node with data array containing media info
  const dataNode = nodes.find(n => n?.data && Array.isArray(n.data) && n.data.length >= 4)
  if (!dataNode) return null
  
  const data = dataNode.data
  // data[0] = { media: 1 }
  // data[1] = media object with numeric refs (indices into data array)
  // data[2] = numeric ref to main refs object (or direct refs)
  // data[3+] = string values and object values (all accessible by their index in data array)
  
  const media = data[1]
  if (!media) return null
  
  // Resolve any value that might be a numeric index into the data array
  const resolve = (val) => {
    if (typeof val === 'number' && val >= 0 && val < data.length) {
      const resolved = data[val]
      // If the resolved value is also a number, resolve it recursively
      if (typeof resolved === 'number') return resolve(resolved)
      return resolved
    }
    if (val && typeof val === 'object' && val['ja-jp']) {
      const jaVal = val['ja-jp']
      if (typeof jaVal === 'number') return resolve(jaVal)
      return jaVal
    }
    return val
  }
  
  // Resolve episode number with single-level indirection
  // ep.number can be: direct episode number (3) OR index to episode number (46 -> data[46] = 2)
  const resolveEpisodeNumber = (ep) => {
    const num = ep?.number
    if (typeof num !== 'number') return null
    // Try one level of indirection
    if (num >= 0 && num < data.length) {
      const indirect = data[num]
      if (typeof indirect === 'number' && indirect > 0 && indirect < 1000) {
        return indirect // This is the actual episode number
      }
    }
    // If indirection doesn't yield a plausible episode number, use direct value
    if (num > 0 && num < 1000) return num
    return null
  }
  
  const title = resolve(media.title)
  const akaJa = resolve(media.aka)?.['ja-jp'] || ''
  const synopsis = resolve(media.synopsis)
  const poster = resolve(media.poster)
  const backdrop = resolve(media.backdrop)
  const category = resolve(media.category)
  const slug = resolve(media.slug)
  const status = resolve(media.status)
  const episodesCount = resolve(media.episodesCount)
  const score = resolve(media.score)
  
  // Extract episodes - two possible structures:
  // 1. Seasons with episodes (seasons -> episodes)
  // 2. Direct episodes array (media.episodes -> episode objects)
  const episodes = []
  
  // Try structure 1: seasons
  const seasonsRef = media.seasons
  const seasons = resolve(seasonsRef)
  
  if (Array.isArray(seasons) && seasons.length > 0) {
    for (const season of seasons) {
      if (!season) continue
      const seasonObj = resolve(season)
      if (!seasonObj || !seasonObj.episodes) continue
      const seasonNum = resolve(seasonObj.number) || resolve(seasonObj.season)
      const epRefs = seasonObj.episodes
      if (!Array.isArray(epRefs)) continue
      
      for (const epRef of epRefs) {
        const ep = resolve(epRef)
        if (!ep) continue
        const epNum = resolveEpisodeNumber(ep)
        const epSlug = resolve(ep.slug)
        const variants = ep.variants ? resolve(ep.variants) : []
        if (epNum && epSlug) {
          episodes.push({
            id: ep.id,
            numero: Number(epNum),
            season: seasonNum,
            slug: epSlug,
            variants: Array.isArray(variants) ? variants.filter(Boolean) : [],
            url: `${DEFAULT_BASE}/media/${slug}/${epNum}/`
          })
        }
      }
    }
  }
  
  // Try structure 2: direct episodes array (if no seasons found)
  if (episodes.length === 0) {
    const epsRef = media.episodes
    const epsArray = resolve(epsRef)
    if (Array.isArray(epsArray)) {
      for (const epRef of epsArray) {
        const ep = resolve(epRef)
        if (!ep) continue
        const epNum = resolveEpisodeNumber(ep)
        // Episode slug is usually just the number
        const epSlug = epNum ? String(epNum) : null
        const variants = ep.variants ? resolve(ep.variants) : []
        // Try to get season from episode object or default to 1
        const seasonNum = resolve(ep.season) || 1
        if (epNum) {
          episodes.push({
            id: ep.id,
            numero: Number(epNum),
            season: seasonNum,
            slug: epSlug,
            variants: Array.isArray(variants) ? variants.filter(Boolean) : [],
            url: `${DEFAULT_BASE}/media/${slug}/${epNum}/`
          })
        }
      }
    }
  }
  
  return {
    id: media.id,
    title: decodeEntities(String(title || '')).trim(),
    titleJapanese: akaJa ? decodeEntities(String(akaJa)).trim() : '',
    slug: slug ? String(slug).trim() : '',
    synopsis: synopsis ? decodeEntities(String(synopsis)).trim() : '',
    poster: absoluteUrl(poster),
    backdrop: absoluteUrl(backdrop),
    category: category?.slug || category?.name || '',
    status,
    episodesCount,
    score,
    episodes,
    url: slug ? `${DEFAULT_BASE}/media/${slug}/` : ''
  }
}

function parseEpisode(json) {
  const nodes = json?.nodes
  if (!nodes) return { embeds: [], downloads: [] }
  
  // Find the episode data node - look for node with data[0] containing embeds/downloads refs
  const dataNode = nodes.find(n => n?.data && n.data[0]?.embeds !== undefined && n.data[0]?.downloads !== undefined)
  if (!dataNode) return { embeds: [], downloads: [] }
  
  const data = dataNode.data
  const header = data[0]
  const embedsIdx = header.embeds
  const downloadsIdx = header.downloads
  
  // Resolve function for this node's data array
  const resolve = (val) => {
    if (typeof val === 'number' && val >= 0 && val < data.length) {
      return data[val]
    }
    return val
  }
  
  const parseLangServers = (langObj) => {
    const servers = []
    if (!langObj || typeof langObj !== 'object') return servers
    
    for (const langKey of Object.keys(langObj)) {
      const listIdx = langObj[langKey]
      const list = resolve(listIdx)
      if (!Array.isArray(list)) continue
      
      // List is array of indices pointing to pair objects
      // Each pair object: { server: serverRef, url: urlRef }
      for (const pairIdx of list) {
        const pair = resolve(pairIdx)
        if (!pair || typeof pair !== 'object') continue
        
        const serverRef = pair.server
        const urlRef = pair.url
        if (serverRef === undefined || urlRef === undefined) continue
        
        const server = resolve(serverRef)
        const url = resolve(urlRef)
        if (server && url) {
          servers.push({
            server: decodeEntities(String(server)).trim(),
            url: absoluteUrl(url)
          })
        }
      }
    }
    return servers
  }
  
  const embedsObj = resolve(embedsIdx)
  const downloadsObj = resolve(downloadsIdx)
  
  const embeds = parseLangServers(embedsObj)
  const downloads = parseLangServers(downloadsObj)
  
  return { embeds, downloads }
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

function isMovieResult(result) {
  return /pel[ií]cula|movie|film|OVA|ONA|Special/i.test(result.category || '')
}

function scoreAnimeResult(result, meta) {
  const wanted = [meta.title, ...(meta.aliases || [])].filter(Boolean)
  const offered = [result.title, result.titleJapanese].filter(Boolean)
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

  // Bonus for exact alias match
  const offeredKeys = offered.map(t => normalizeTitle(t)).filter(Boolean)
  for (const alias of (meta.aliases || [])) {
    const key = normalizeTitle(alias)
    if (!key) continue
    if (offeredKeys.includes(key)) {
      best += 0.2
      break
    }
  }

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

class AnimeAV1Client {
  constructor({ config, http, cache, logger }) {
    this.config = config || {}
    this.http = http
    this.cache = cache
    this.logger = logger
    const base = this.config.animeav1 && this.config.animeav1.baseUrl
    this.baseUrl = String(base || DEFAULT_BASE).replace(/\/+$/g, '')
  }

  async search(query) {
    const clean = String(query || '').replace(/\s+/g, ' ').trim()
    if (!clean) return []
    return this.cache.wrap(`animeav1:search:${normalizeTitle(clean)}`, 6 * 60 * 60 * 1000, async () => {
      // Search by fetching catalog pages and filtering locally
      // The site doesn't seem to have a search API, so we'll fetch first few catalog pages
      const maxPages = 3 // Fetch first 3 pages (60 items) for search
      const q = normalizeTitle(clean)
      const allResults = []
      
      for (let page = 1; page <= maxPages; page++) {
        const url = `${this.baseUrl}/catalogo/__data.json` + (page > 1 ? `?page=${page}` : '')
        try {
          const { response, json } = await this.http.json(url, { referer: `${this.baseUrl}/` })
          if (!response.ok) break
          const { results } = parseCatalog(json)
          const filtered = results.filter(r => 
            normalizeTitle(r.title).includes(q) || 
            (r.titleJapanese && normalizeTitle(r.titleJapanese).includes(q))
          )
          for (const r of filtered) {
            if (!allResults.some(existing => existing.id === r.id)) {
              allResults.push(r)
            }
          }
          // If we got less than 20 results, we're on the last page
          if (results.length < 20) break
        } catch (error) {
          this.logger && this.logger.warn(`[animeav1] catálogo página ${page}: ${error.message}`)
          break
        }
      }
      return allResults
    })
  }

  async getCatalog(page = 1) {
    return this.cache.wrap(`animeav1:catalog:${page}`, 2 * 60 * 60 * 1000, async () => {
      const url = `${this.baseUrl}/catalogo/__data.json`
      const { response, json } = await this.http.json(url, { referer: `${this.baseUrl}/` })
      if (!response.ok) return { results: [], total: 0 }
      return parseCatalog(json)
    })
  }

  async getAnime(slug) {
    return this.cache.wrap(`animeav1:anime:${slug}`, 2 * 60 * 60 * 1000, async () => {
      const url = `${this.baseUrl}/media/${encodeURIComponent(slug)}/__data.json`
      const { response, json } = await this.http.json(url, { referer: `${this.baseUrl}/` })
      if (!response.ok) return null
      return parseAnime(json)
    })
  }

  async getEpisode(slug, numero) {
    return this.cache.wrap(`animeav1:episode:${slug}:${numero}`, 2 * 60 * 60 * 1000, async () => {
      const url = `${this.baseUrl}/media/${encodeURIComponent(slug)}/${encodeURIComponent(numero)}/__data.json`
      const { response, json } = await this.http.json(url, { referer: `${this.baseUrl}/` })
      if (!response.ok) return { embeds: [], downloads: [] }
      return parseEpisode(json)
    })
  }

  async findEpisode(anime, targetNumero, targetSeason = null) {
    // Anime object from getAnime already has episodes array
    if (!anime?.episodes?.length) return null
    
    let candidates = anime.episodes
    if (targetSeason) {
      candidates = candidates.filter(ep => ep.season === targetSeason)
    }
    
    const found = candidates.find(ep => Math.abs(ep.numero - targetNumero) < 0.001)
    return found || null
  }
}

module.exports = {
  AnimeAV1Client,
  absoluteUrl,
  isMovieResult,
  isPlayerHost,
  parseCatalog,
  parseAnime,
  parseEpisode,
  pickAnimeResult,
  scoreAnimeResult
}