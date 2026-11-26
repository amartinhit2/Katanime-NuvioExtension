'use strict'

const { HttpClient } = require('./http')
const {
  decodeEntities,
  normalizeTitle,
  sleep,
  titleSimilarity
} = require('./util')

const CINEMETA_URL = 'https://v3-cinemeta.strem.io'
const KITSU_URL = 'https://kitsu.io/api/edge'
const JIKAN_URL = 'https://api.jikan.moe/v4'
const ANILIST_URL = 'https://graphql.anilist.co'
const TMDB_URL = 'https://api.themoviedb.org/3'

function firstYear(value) {
  const match = /\b(19|20)\d{2}\b/.exec(String(value ?? ''))
  return match ? Number(match[0]) : null
}

function addAlias(list, value) {
  const clean = decodeEntities(value ?? '').replace(/\s+/g, ' ').trim()
  if (!clean || clean.length < 2) return
  const key = normalizeTitle(clean)
  if (!key) return
  if (list.some((alias) => normalizeTitle(alias) === key)) return
  list.push(clean)
}

function seasonsFromVideos(videos) {
  const seasons = {}
  if (!Array.isArray(videos)) return seasons
  for (const video of videos) {
    const season = Number(video.season)
    if (!Number.isFinite(season) || season <= 0) continue
    seasons[season] = (seasons[season] || 0) + 1
  }
  return seasons
}

function finalizeMeta(meta) {
  const seasons = {}
  for (const [key, value] of Object.entries(meta.seasons || {})) {
    const season = Number(key)
    const count = Number(value)
    if (Number.isFinite(season) && season > 0 && Number.isFinite(count) && count > 0) {
      seasons[season] = count
    }
  }

  const seasonNumbers = Object.keys(seasons).map(Number).sort((a, b) => a - b)
  const totalEpisodes = Object.values(seasons).reduce((sum, count) => sum + count, 0)

  return {
    ...meta,
    aliases: Array.isArray(meta.aliases) ? meta.aliases.filter(Boolean) : [],
    seasons,
    seasonNumbers,
    totalEpisodes,
    maxSeason: seasonNumbers.length ? seasonNumbers[seasonNumbers.length - 1] : null,
    seasonCount: seasonNumbers.length
  }
}

function extractEpisodeTitle(videos, season, episode) {
  if (!Array.isArray(videos)) return ''
  const video = videos.find((item) => Number(item.season) === Number(season) && Number(item.episode) === Number(episode))
  return video?.name || video?.title || ''
}

class MetaResolver {
  constructor({ config, cache, logger }) {
    this.config = config
    this.cache = cache
    this.logger = logger
    this.http = new HttpClient({
      userAgent: config.katanime.userAgent,
      language: config.language,
      timeoutMs: config.requestTimeoutMs,
      logger
    })
    this.jikanQueue = Promise.resolve()
    this.lastJikanAt = 0
    this.warnedTmdb = false
  }

  async resolve({ type, base, season, episode }) {
    const prefix = base.includes(':') ? base.split(':')[0].toLowerCase() : 'tt'
    let meta = null

    try {
      switch (prefix) {
        case 'kitsu':
          meta = await this.fromKitsu(base, type)
          break
        case 'mal':
          meta = await this.fromJikan(base, type)
          break
        case 'anilist':
          meta = await this.fromAniList(base, type)
          break
        case 'tmdb':
          meta = await this.fromTmdb(base, type)
          break
        case 'tt':
        default:
          meta = await this.fromCinemeta(base, type)
          if (!meta) meta = await this.fromCinemeta(base, type === 'movie' ? 'series' : 'movie')
          break
      }
    } catch (error) {
      this.logger.warn(`[meta] error resolviendo ${base}: ${error.message}`)
      return null
    }

    if (!meta) return null

    const resolved = finalizeMeta(meta)
    if (this.config.enrichAliases) {
      await Promise.race([
        this.enrichAliases(resolved).catch((error) => {
          this.logger.debug(`[meta] no se pudieron enriquecer alias: ${error.message}`)
        }),
        new Promise((resolve) => {
          const timer = setTimeout(resolve, 5000)
          if (typeof timer.unref === 'function') timer.unref()
        })
      ])
    }

    const result = {
      ...resolved,
      aliases: [...resolved.aliases],
      season: season ?? null,
      episode: episode ?? null,
      episodeTitle: extractEpisodeTitle(meta.videos, season, episode) ||
        extractEpisodeTitle(meta.episodeTitles, season, episode)
    }

    return result
  }

  async fromCinemeta(base, type) {
    if (!/^tt\d+$/i.test(base)) return null
    const kind = type === 'movie' ? 'movie' : 'series'
    return this.cache.wrap(`meta:cinemeta:${kind}:${base}`, 24 * 60 * 60 * 1000, async () => {
      const { response, json } = await this.http.json(`${CINEMETA_URL}/meta/${kind}/${encodeURIComponent(base)}.json`)
      if (!response.ok || !json?.meta) return null
      const data = json.meta
      const aliases = []
      addAlias(aliases, data.name)
      addAlias(aliases, data.originalName)
      if (Array.isArray(data.aliases)) data.aliases.forEach((alias) => addAlias(aliases, alias))
      if (Array.isArray(data.genres) && type === 'movie') {
        // No aporta titulos, pero mantenemos la estructura por compatibilidad.
      }

      return finalizeMeta({
        source: 'cinemeta',
        base,
        title: data.name || data.originalName || base,
        aliases,
        year: firstYear(data.year || data.releaseInfo),
        type: data.type || kind,
        format: data.type || kind,
        videos: Array.isArray(data.videos) ? data.videos : [],
        seasons: seasonsFromVideos(data.videos),
        description: data.description || '',
        imdbId: kind === 'series' && data.imdb_id ? data.imdb_id : base
      })
    })
  }

  async fromKitsu(base, type) {
    const id = base.replace(/^kitsu:/i, '')
    if (!/^\d+$/.test(id)) return null
    return this.cache.wrap(`meta:kitsu:${id}`, 24 * 60 * 60 * 1000, async () => {
      const { response, json } = await this.http.json(`${KITSU_URL}/anime/${id}`)
      if (!response.ok || !json?.data) return null
      const data = json.data.attributes || {}
      const titles = data.titles || {}
      const aliases = []
      addAlias(aliases, data.canonicalTitle)
      addAlias(aliases, titles.en)
      addAlias(aliases, titles.en_jp)
      addAlias(aliases, titles.ja_jp)
      if (Array.isArray(data.abbreviatedTitles)) data.abbreviatedTitles.forEach((title) => addAlias(aliases, title))

      const episodeCount = Number(data.episodeCount) || 0
      const format = String(data.subtype || '').toLowerCase()
      const isMovie = format === 'movie'
      const seasons = !isMovie && episodeCount > 0 ? { 1: episodeCount } : {}

      return finalizeMeta({
        source: 'kitsu',
        base,
        title: data.canonicalTitle || titles.en || titles.en_jp || titles.ja_jp || base,
        aliases,
        year: firstYear(data.startDate),
        type: isMovie ? 'movie' : 'series',
        format: data.subtype || 'TV',
        seasons,
        description: data.synopsis || ''
      })
    })
  }

  async jikanRequest(path) {
    const run = async () => {
      const wait = Math.max(0, 400 - (Date.now() - this.lastJikanAt))
      if (wait) await sleep(wait)
      this.lastJikanAt = Date.now()
      const result = await this.http.json(`${JIKAN_URL}${path}`, { timeoutMs: 5000, retries: 0 })
      if (result.response.status === 429) {
        await sleep(1200)
        this.lastJikanAt = Date.now()
        return this.http.json(`${JIKAN_URL}${path}`, { timeoutMs: 5000, retries: 0 })
      }
      return result
    }

    const promise = this.jikanQueue.then(run, run)
    this.jikanQueue = promise.then(() => undefined, () => undefined)
    return promise
  }

  async fromJikan(base, type) {
    const id = base.replace(/^mal:/i, '')
    if (!/^\d+$/.test(id)) return null

    // AniList permite consultar por idMal y responde mucho mas rapido que
    // Jikan, que ademas suele estar caido o limitado. Si no hay datos,
    // probamos Jikan como respaldo.
    const fromAniList = await this.fromAniListByMal(base, id, type)
    if (fromAniList) return fromAniList

    return this.cache.wrap(`meta:jikan:${id}`, 24 * 60 * 60 * 1000, async () => {
      const { response, json } = await this.jikanRequest(`/anime/${id}`)
      if (!response.ok || !json?.data) return null
      const data = json.data
      const aliases = []
      addAlias(aliases, data.title)
      addAlias(aliases, data.title_english)
      addAlias(aliases, data.title_japanese)
      for (const item of data.titles || []) addAlias(aliases, item.title)
      for (const title of data.title_synonyms || []) addAlias(aliases, title)

      const format = String(data.type || '').toLowerCase()
      const isMovie = format === 'movie'
      const episodes = Number(data.episodes) || 0
      const seasons = !isMovie && episodes > 0 ? { 1: episodes } : {}

      return finalizeMeta({
        source: 'jikan',
        base,
        title: data.title_english || data.title || data.title_japanese || base,
        aliases,
        year: Number(data.year) || firstYear(data.aired?.prop?.from?.year),
        type: isMovie ? 'movie' : 'series',
        format: data.type || 'TV',
        seasons,
        description: data.synopsis || ''
      })
    })
  }

  async fetchAniListMedia(variables) {
    const query = `query ($id: Int, $idMal: Int) {
      Media(id: $id, idMal: $idMal, type: ANIME) {
        id
        idMal
        title { romaji english native }
        synonyms
        seasonYear
        episodes
        format
        description(asHtml: false)
      }
    }`

    const response = await this.http.request(ANILIST_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables })
    })
    const text = await response.text()
    if (!response.ok) return null

    let json
    try {
      json = JSON.parse(text)
    } catch {
      return null
    }

    return json?.data?.Media || null
  }

  buildAniListMeta(data, base) {
    const aliases = []
    addAlias(aliases, data.title?.romaji)
    addAlias(aliases, data.title?.english)
    addAlias(aliases, data.title?.native)
    for (const title of data.synonyms || []) addAlias(aliases, title)

    const format = String(data.format || '').toUpperCase()
    const isMovie = format === 'MOVIE'
    const episodes = Number(data.episodes) || 0
    const seasons = !isMovie && episodes > 0 ? { 1: episodes } : {}

    return finalizeMeta({
      source: 'anilist',
      base,
      title: data.title?.english || data.title?.romaji || data.title?.native || base,
      aliases,
      year: Number(data.seasonYear) || null,
      type: isMovie ? 'movie' : 'series',
      format: data.format || 'TV',
      seasons,
      description: data.description || '',
      malId: data.idMal || null
    })
  }

  async fromAniListByMal(base, malId, type) {
    const id = Number(malId)
    if (!Number.isFinite(id) || id <= 0) return null
    return this.cache.wrap(`meta:anilist-mal:${id}:${type}`, 24 * 60 * 60 * 1000, async () => {
      const data = await this.fetchAniListMedia({ idMal: id })
      if (!data) return null
      return this.buildAniListMeta(data, base)
    })
  }

  async fromAniList(base, type) {
    const id = Number(base.replace(/^anilist:/i, ''))
    if (!Number.isFinite(id) || id <= 0) return null
    return this.cache.wrap(`meta:anilist:${id}`, 24 * 60 * 60 * 1000, async () => {
      const data = await this.fetchAniListMedia({ id })
      if (!data) return null
      return this.buildAniListMeta(data, base)
    })
  }

  async tmdbRequest(path, params = {}) {
    const key = String(this.config.tmdbApiKey || '').trim()
    if (!key) {
      if (!this.warnedTmdb) {
        this.warnedTmdb = true
        this.logger.warn('[meta] se solicito un id tmdb pero no hay tmdbApiKey configurada')
      }
      return null
    }

    const url = new URL(`${TMDB_URL}${path}`)
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value)

    const headers = { Accept: 'application/json' }
    if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`
    else url.searchParams.set('api_key', key)
    url.searchParams.set('language', 'es-ES')

    const response = await this.http.request(url.toString(), { headers })
    if (!response.ok) return null
    try {
      return await response.json()
    } catch {
      return null
    }
  }

  async fromTmdb(base, type) {
    const id = base.replace(/^tmdb:/i, '')
    if (!/^\d+$/.test(id)) return null
    return this.cache.wrap(`meta:tmdb:${type}:${id}`, 24 * 60 * 60 * 1000, async () => {
      const kind = type === 'movie' ? 'movie' : 'tv'
      const data = await this.tmdbRequest(`/${kind}/${id}`)
      if (!data) return null

      const aliases = []
      addAlias(aliases, data.name || data.title)
      addAlias(aliases, data.original_name || data.original_title)

      try {
        const alt = await this.tmdbRequest(`/${kind}/${id}/alternative_titles`)
        for (const item of alt?.results || alt?.titles || []) addAlias(aliases, item.title)
      } catch {
        // Los titulos alternativos son opcionales.
      }

      const seasons = {}
      if (kind === 'tv') {
        for (const season of data.seasons || []) {
          const number = Number(season.season_number)
          const count = Number(season.episode_count)
          if (number > 0 && count > 0) seasons[number] = count
        }
      }

      return finalizeMeta({
        source: 'tmdb',
        base,
        title: data.name || data.title || data.original_name || data.original_title || base,
        aliases,
        year: firstYear(data.first_air_date || data.release_date),
        type: kind === 'movie' ? 'movie' : 'series',
        format: kind === 'movie' ? 'MOVIE' : 'TV',
        seasons,
        description: data.overview || ''
      })
    })
  }

  async enrichAliases(meta) {
    if (!meta.title) return
    if (['jikan', 'anilist', 'kitsu'].includes(meta.source)) return

    // AniList responde rapido y aporta el titulo romaji, que es el que suele
    // usar Katanime. Kitsu y Jikan quedan como respaldo si AniList falla.
    const anilist = await this.searchAniListTitles(meta.title, meta.year, meta.type)
    if (anilist) {
      addAlias(meta.aliases, anilist.title?.romaji)
      addAlias(meta.aliases, anilist.title?.english)
      addAlias(meta.aliases, anilist.title?.native)
      for (const title of anilist.synonyms || []) addAlias(meta.aliases, title)
      return
    }

    const kitsu = await this.searchKitsuTitles(meta.title, meta.year, meta.type)
    if (kitsu) {
      addAlias(meta.aliases, kitsu.canonicalTitle)
      addAlias(meta.aliases, kitsu.titles?.en)
      addAlias(meta.aliases, kitsu.titles?.en_jp)
      addAlias(meta.aliases, kitsu.titles?.ja_jp)
      for (const title of kitsu.abbreviatedTitles || []) addAlias(meta.aliases, title)
      return
    }

    const match = await this.searchJikanTitles(meta.title, meta.year)
    if (!match) return

    addAlias(meta.aliases, match.title)
    addAlias(meta.aliases, match.title_english)
    addAlias(meta.aliases, match.title_japanese)
    for (const item of match.titles || []) addAlias(meta.aliases, item.title)
    for (const title of match.title_synonyms || []) addAlias(meta.aliases, title)
  }

  async searchAniListTitles(title, year, type) {
    const key = `meta:anilist-search:${normalizeTitle(title)}:${year || ''}:${type || ''}`
    return this.cache.wrap(key, 24 * 60 * 60 * 1000, async () => {
      const query = `query ($search: String) {
        Page(perPage: 10) {
          media(search: $search, type: ANIME, sort: SEARCH_MATCH) {
            id
            seasonYear
            format
            title { romaji english native }
            synonyms
          }
        }
      }`

      let response
      let json
      try {
        response = await this.http.request(ANILIST_URL, {
          method: 'POST',
          timeoutMs: 6000,
          retries: 0,
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ query, variables: { search: title } })
        })
        if (!response.ok) return null
        json = await response.json()
      } catch (error) {
        this.logger.debug(`[meta] AniList no disponible: ${error.message}`)
        return null
      }

      const items = json?.data?.Page?.media
      if (!Array.isArray(items) || !items.length) return null

      let best = null
      let bestScore = 0

      for (const item of items) {
        const names = [
          item.title?.romaji,
          item.title?.english,
          item.title?.native,
          ...(item.synonyms || [])
        ].filter(Boolean)

        let score = 0
        for (const name of names) score = Math.max(score, titleSimilarity(title, name))

        if (item.title?.english && normalizeTitle(item.title.english) === normalizeTitle(title)) score += 0.2
        if (item.title?.romaji && normalizeTitle(item.title.romaji) === normalizeTitle(title)) score += 0.2
        score += this.formatBonus(item.format, type)

        const itemYear = Number(item.seasonYear) || null
        if (year && itemYear) {
          const diff = Math.abs(Number(year) - itemYear)
          if (diff === 0) score += 0.1
          else if (diff <= 1) score += 0.05
          else if (diff > 4) score -= 0.1
        }

        if (score > bestScore) {
          bestScore = score
          best = item
        }
      }

      return bestScore >= 0.62 ? best : null
    })
  }

  async searchKitsuTitles(title, year, type) {
    const key = `meta:kitsu-search:${normalizeTitle(title)}:${year || ''}:${type || ''}`
    return this.cache.wrap(key, 24 * 60 * 60 * 1000, async () => {
      let response
      let json
      try {
        response = await this.http.request(
          `${KITSU_URL}/anime?filter[text]=${encodeURIComponent(title)}&page[limit]=10`,
          {
            timeoutMs: 6000,
            retries: 0,
            headers: { Accept: 'application/vnd.api+json' }
          }
        )
        if (!response.ok) return null
        json = await response.json()
      } catch (error) {
        this.logger.debug(`[meta] Kitsu no disponible: ${error.message}`)
        return null
      }

      const items = Array.isArray(json?.data) ? json.data : []
      if (!items.length) return null

      let best = null
      let bestScore = 0

      for (const item of items) {
        const data = item.attributes || {}
        const titles = data.titles || {}
        const names = [
          data.canonicalTitle,
          titles.en,
          titles.en_jp,
          titles.en_us,
          titles.ja_jp,
          ...(data.abbreviatedTitles || [])
        ].filter(Boolean)

        let score = 0
        for (const name of names) score = Math.max(score, titleSimilarity(title, name))
        if (data.canonicalTitle && normalizeTitle(data.canonicalTitle) === normalizeTitle(title)) score += 0.2
        if (titles.en && normalizeTitle(titles.en) === normalizeTitle(title)) score += 0.15
        score += this.formatBonus(String(data.subtype || '').toUpperCase(), type)

        const itemYear = firstYear(data.startDate)
        if (year && itemYear) {
          const diff = Math.abs(Number(year) - itemYear)
          if (diff === 0) score += 0.1
          else if (diff <= 1) score += 0.05
          else if (diff > 4) score -= 0.1
        }

        if (score > bestScore) {
          bestScore = score
          best = data
        }
      }

      return bestScore >= 0.62 ? best : null
    })
  }

  formatBonus(format, type) {
    const value = String(format || '').toUpperCase()
    if (type === 'movie') {
      if (value === 'MOVIE') return 0.15
      if (value === 'TV' || value === 'TV_SHORT') return -0.2
      return 0
    }
    if (value === 'MOVIE') return -0.2
    if (value === 'TV' || value === 'TV_SHORT' || value === 'ONA') return 0.08
    return 0
  }

  async searchJikanTitles(title, year) {
    const key = `meta:jikan-search:${normalizeTitle(title)}:${year || ''}`
    return this.cache.wrap(key, 24 * 60 * 60 * 1000, async () => {
      let response
      let json
      try {
        const result = await this.jikanRequest(`/anime?q=${encodeURIComponent(title)}&limit=6&sfw=true`)
        response = result.response
        json = result.json
      } catch (error) {
        this.logger.debug(`[meta] Jikan no disponible: ${error.message}`)
        return null
      }
      if (!response.ok || !Array.isArray(json?.data) || !json.data.length) return null

      let best = null
      let bestScore = 0

      for (const item of json.data) {
        const names = [
          item.title,
          item.title_english,
          item.title_japanese,
          ...(item.titles || []).map((entry) => entry.title),
          ...(item.title_synonyms || [])
        ].filter(Boolean)

        let score = 0
        for (const name of names) {
          score = Math.max(score, titleSimilarity(title, name))
        }

        if (item.title_english && normalizeTitle(item.title_english) === normalizeTitle(title)) score += 0.2
        if (item.title && normalizeTitle(item.title) === normalizeTitle(title)) score += 0.2
        const itemYear = Number(item.year) || firstYear(item.aired?.prop?.from?.year)
        if (year && itemYear) {
          const diff = Math.abs(Number(year) - itemYear)
          if (diff === 0) score += 0.1
          else if (diff <= 1) score += 0.05
          else if (diff > 4) score -= 0.1
        }

        if (score > bestScore) {
          bestScore = score
          best = item
        }
      }

      return bestScore >= 0.62 ? best : null
    })
  }
}

module.exports = {
  MetaResolver,
  addAlias,
  finalizeMeta,
  seasonsFromVideos
}
