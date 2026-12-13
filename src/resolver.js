'use strict'

const {
  extractSeasonInfo,
  formatBytes,
  mapLimit,
  normalizeTitle,
  ordinal,
  sleep,
  slugVariants,
  slugify
} = require('./util')
const {
  applyEpisodeCountScore,
  episodeNumbers,
  looksLikeEarlierSeason,
  rankCandidates
} = require('./matcher')
const { detectHost } = require('./extractors')
const { isPlayerHost, pickAnimeResult } = require('./animeyt')
const { isPlayerHost: isPlayerHostAv1, pickAnimeResult: pickAnimeResultAv1 } = require('./animeav1')

const SUPPORTED_PREFIXES = new Set(['tt', 'kitsu', 'mal', 'anilist', 'tmdb', 'katanime'])

function parseMediaId(value) {
  const decoded = decodeURIComponent(String(value ?? ''))
  const parts = decoded.split(':').filter((part) => part !== '')
  if (!parts.length) return null

  let base
  let rest

  if (/^tt\d+$/i.test(parts[0])) {
    base = parts[0]
    rest = parts.slice(1)
  } else if (/^(kitsu|mal|anilist|tmdb|katanime)$/i.test(parts[0]) && parts[1]) {
    base = `${parts[0].toLowerCase()}:${parts[1]}`
    rest = parts.slice(2)
  } else {
    base = parts[0]
    rest = parts.slice(1)
  }

  const prefix = base.includes(':') ? base.split(':')[0].toLowerCase() : 'tt'
  if (!SUPPORTED_PREFIXES.has(prefix)) return null
  if (prefix === 'tt' && !/^tt\d+$/i.test(base)) return null

  const season = rest.length >= 1 && rest[0] !== '' ? Number(rest[0]) : null
  const episode = rest.length >= 2 && rest[1] !== '' ? Number(rest[1]) : null

  return {
    base,
    prefix,
    season: Number.isFinite(season) ? season : null,
    episode: Number.isFinite(episode) ? episode : null
  }
}

function uniqueTitles(values) {
  const output = []
  for (const value of values) {
    const clean = String(value ?? '').replace(/\s+/g, ' ').trim()
    if (!clean) continue
    const key = normalizeTitle(clean)
    if (!key) continue
    if (output.some((title) => normalizeTitle(title) === key)) continue
    output.push(clean)
  }
  return output
}

function buildQueries(meta) {
  const aliases = uniqueTitles([meta.title, ...(meta.aliases || [])])
  const primary = aliases[0]
  const secondary = aliases.find((alias) => normalizeTitle(alias) !== normalizeTitle(primary))
  const queries = []
  const add = (value) => {
    const clean = String(value ?? '').replace(/\s+/g, ' ').trim()
    if (!clean) return
    const key = normalizeTitle(clean)
    if (queries.some((query) => normalizeTitle(query) === key)) return
    queries.push(clean)
  }

  if (!primary) return queries
  add(primary)
  const primaryInfo = extractSeasonInfo(primary)

  if (meta.type === 'series' && meta.season) {
    add(`${primaryInfo.base} ${ordinal(meta.season)} season`)
    add(`${primaryInfo.base} season ${meta.season}`)
  } else {
    add(`${primary} movie`)
  }

  if (secondary) {
    add(secondary)
    if (meta.type === 'series' && meta.season) {
      add(`${extractSeasonInfo(secondary).base} ${ordinal(meta.season)} season`)
    }
  }

  if (meta.type === 'series' && meta.season >= 4) {
    add(`${primaryInfo.base} final season`)
  }

  return queries
}

function buildSlugProbes(meta) {
  const aliases = uniqueTitles([meta.title, ...(meta.aliases || [])]).slice(0, 3)
  const slugs = []
  const add = (value) => {
    const slug = slugify(value)
    if (slug && !slugs.includes(slug)) slugs.push(slug)
  }

  for (const alias of aliases) {
    const info = extractSeasonInfo(alias)
    add(info.base)
    for (const variant of slugVariants(alias, meta.type === 'movie' ? null : meta.season).slice(0, 3)) {
      add(variant)
    }
    if (meta.type === 'movie') {
      add(`${slugify(info.base)}-movie`)
      add(`${slugify(info.base)}-pelicula`)
    }
  }

  return slugs
}

function mergeCandidates(searchHits, probed) {
  const byUrl = new Map()

  for (const hit of searchHits) {
    const existing = byUrl.get(hit.url)
    if (!existing) {
      byUrl.set(hit.url, { ...hit })
    } else {
      existing.hitRank = Math.min(existing.hitRank ?? Number.MAX_SAFE_INTEGER, hit.hitRank ?? Number.MAX_SAFE_INTEGER)
    }
  }

  for (const candidate of probed) {
    if (!candidate) continue
    const existing = byUrl.get(candidate.url)
    if (!existing) {
      byUrl.set(candidate.url, { ...candidate })
    } else {
      existing.source = 'slug'
      existing.title = candidate.title || existing.title
      existing.altTitles = candidate.altTitles || existing.altTitles
      existing.type = candidate.type || existing.type
      existing.year = candidate.year || existing.year
    }
  }

  return [...byUrl.values()]
}

function attachPartOffsets(candidates) {
  const groups = new Map()

  for (const candidate of candidates) {
    const info = candidate.seasonInfo || extractSeasonInfo(candidate.title)
    const part = Number(info.part || info.cour) || 1
    const base = normalizeTitle(info.base)
    if (!base) continue
    if (!groups.has(base)) groups.set(base, [])
    groups.get(base).push({ candidate, part })
  }

  for (const group of groups.values()) {
    for (const item of group) {
      if (item.part <= 1) continue
      let offset = 0
      let complete = true
      for (let part = 1; part < item.part; part += 1) {
        const previous = group.find((entry) => entry.part === part)
        if (!previous || !previous.candidate.total) {
          complete = false
          break
        }
        offset += Number(previous.candidate.total) || 0
      }
      if (complete && offset > 0) item.candidate.partOffset = offset
    }
  }
}

class StreamResolver {
  constructor({ config, cache, logger, meta, katanime, animeyt, animeav1, mega, extractors, proxy }) {
    this.config = config
    this.cache = cache
    this.logger = logger
    this.meta = meta
    this.katanime = katanime
    this.animeyt = animeyt || null
    this.animeav1 = animeav1 || null
    this.mega = mega
    this.extractors = extractors || null
    this.proxy = proxy || null
  }

  async buildCandidates(meta) {
    const queries = buildQueries(meta).slice(0, this.config.maxSearchQueries)
    const slugs = buildSlugProbes(meta).slice(0, this.config.maxSlugProbes)

    const [searchResults, probeResults] = await Promise.all([
      mapLimit(queries, 2, async (query) => {
        try {
          return { query, results: await this.katanime.search(query) }
        } catch (error) {
          this.logger.debug(`[resolver] busqueda fallida "${query}": ${error.message}`)
          return { query, results: [] }
        }
      }),
      mapLimit(slugs, 2, async (slug) => {
        try {
          return await this.katanime.probeSlug(slug)
        } catch (error) {
          this.logger.debug(`[resolver] slug fallido "${slug}": ${error.message}`)
          return null
        }
      })
    ])

    const hits = []
    searchResults.forEach((batch, queryIndex) => {
      batch.results.forEach((result, resultIndex) => {
        hits.push({
          ...result,
          hitRank: queryIndex * 3 + resultIndex,
          query: batch.query
        })
      })
    })

    return mergeCandidates(hits, probeResults)
  }

  async findEpisodePage(candidate, numero) {
    let page = await this.katanime.getEpisodePage(candidate.slug, numero)
    if (page) return page

    try {
      const found = await this.katanime.findEpisodeByNumber(candidate.url, numero)
      if (found?.url) {
        page = await this.katanime.getEpisodePageByUrl(found.url, candidate.url)
      }
    } catch (error) {
      this.logger.debug(`[resolver] no se encontro el capitulo ${numero} de ${candidate.slug}: ${error.message}`)
    }

    return page || null
  }

  streamTitle(candidate, numero, meta, fileInfo, label = 'Mega') {
    const qualityMatch = /(?:^|[^0-9])(2160p|1080p|720p|480p|360p)/i.exec(fileInfo?.name || '')
    const quality = qualityMatch ? qualityMatch[1].toUpperCase() : ''
    const firstLine = [`Katanime ${label}`, quality].filter(Boolean).join(' · ')
    const mapped = meta.type === 'movie'
      ? 'Película'
      : numero === Number(meta.episode)
        ? `Cap ${numero}`
        : `Cap ${numero} (S${meta.season}E${meta.episode})`
    const secondLine = `${candidate.title} · ${mapped}`
    const detail = fileInfo
      ? [fileInfo.name, fileInfo.size ? formatBytes(fileInfo.size) : ''].filter(Boolean).join(' · ')
      : ''
    const thirdLine = detail || `Enlace ${label}`

    return [firstLine, secondLine, thirdLine].join('\n')
  }

  async buildMegaStream({ candidate, numero, meta, baseUrl, url }) {
    let fileInfo = null
    if (this.config.verifyMegaFiles) {
      try {
        fileInfo = await this.mega.getFileInfo(url)
      } catch (error) {
        if (/ENOENT|not found|no existe|does not exist/i.test(String(error.message || error.code))) {
          this.logger.debug(`[resolver] archivo Mega no disponible: ${error.message}`)
          return null
        }
        this.logger.warn(`[resolver] no se pudo verificar el archivo Mega: ${error.message}`)
      }
    }

    const token = this.mega.createToken(url, fileInfo?.name || `${candidate.slug}-${numero}.mp4`)
    return {
      name: 'Katanime Mega',
      title: this.streamTitle(candidate, numero, meta, fileInfo, 'Mega'),
      url: `${baseUrl}/mega/${token}`,
      behaviorHints: {
        bingeGroup: 'katanime-mega'
      }
    }
  }

  async buildEpisodeStreams({ candidate, numero, meta, baseUrl, seenMega, externalFallback }) {
    const episode = await this.findEpisodePage(candidate, numero)
    if (!episode) return []
    if (externalFallback && !externalFallback.url) externalFallback.url = episode.url

    const players = [...episode.players]
    for (const url of episode.directMega) players.push({ name: 'Mega', encrypted: url })
    if (!players.length) return []

    const seen = seenMega || new Set()
    const limit = Math.max(1, Number(this.config.maxStreams) || 1)
    const selected = players.slice(0, limit + 2)

    const collected = []
    const work = mapLimit(selected, 4, async (player, index) => {
      let resolved
      try {
        resolved = await this.katanime.resolvePlayerLink(player.encrypted, episode.url, player.name)
      } catch (error) {
        this.logger.debug(`[resolver] ${player.name} no resuelto para ${candidate.slug} ${numero}: ${error.message}`)
        return null
      }

      if (!resolved || !resolved.url || seen.has(resolved.url)) return null
      seen.add(resolved.url)

      if (resolved.host === 'mega') {
        const stream = await this.buildMegaStream({ candidate, numero, meta, baseUrl, url: resolved.url })
        if (stream) collected.push({ index, stream })
        return stream
      }

      if (!this.extractors || !this.proxy) return null

      try {
        const extracted = await this.extractors.extract({
          host: resolved.host,
          url: resolved.url,
          referer: episode.url
        })
        if (!extracted || !extracted.url || seen.has(extracted.url)) return null
        seen.add(extracted.url)

        const label = extracted.label || 'Enlace'
        const token = this.proxy.createToken({
          url: extracted.url,
          headers: extracted.headers,
          name: extracted.name,
          type: extracted.type
        })

        const stream = {
          name: `Katanime ${label}`,
          title: this.streamTitle(candidate, numero, meta, { name: extracted.name }, label),
          url: `${baseUrl}/proxy/${token}`,
          behaviorHints: {
            bingeGroup: `katanime-${resolved.host}`
          }
        }
        collected.push({ index, stream })
        return stream
      } catch (error) {
        this.logger.debug(`[resolver] ${player.name} no extraido para ${candidate.slug} ${numero}: ${error.message}`)
        return null
      }
    })

    // No bloqueamos la respuesta esperando a hosts caidos: devolvemos lo que
    // este listo dentro del plazo y dejamos que el resto termine en segundo plano.
    const deadlineMs = Math.min(Math.max(Number(this.config.requestTimeoutMs) || 15000, 8000), 18000)
    await Promise.race([work.catch(() => {}), sleep(deadlineMs)])

    const ordered = collected.sort((left, right) => left.index - right.index)
    const streams = []
    const urls = new Set()
    for (const item of ordered) {
      const stream = item.stream
      if (!stream || !stream.url || urls.has(stream.url)) continue
      urls.add(stream.url)
      streams.push(stream)
      if (streams.length >= limit) break
    }
    return streams
  }

  buildAnimeYtTitle(numero, meta, label, quality) {
    const firstLine = [`AnimeYT ${label}`, quality].filter(Boolean).join(' · ')
    const mapped = meta.type === 'movie'
      ? 'Película'
      : Number(numero) === Number(meta.episode)
        ? `Cap ${numero}`
        : `Cap ${numero} (S${meta.season}E${meta.episode})`
    const secondLine = `${meta.title || 'Anime'} · ${mapped}`
    return [firstLine, secondLine, 'AnimeYT'].join('\n')
  }

  async buildAnimeYtStreams({ meta, numero, baseUrl, seenUrls }) {
    if (!this.animeyt || !this.proxy || this.config.includeAnimeYt === false) return []
    if (!meta || !meta.title) return []

    const seen = seenUrls || new Set()
    const queries = [...new Set(
      [meta.title, ...(meta.aliases || [])]
        .map((title) => String(title || '').replace(/\s+/g, ' ').trim())
        .filter(Boolean)
    )].slice(0, 3)
    if (!queries.length) return []

    const batches = await mapLimit(queries, 2, async (query) => {
      try {
        return await this.animeyt.search(query)
      } catch (error) {
        this.logger.debug(`[resolver] AnimeYT busqueda fallida "${query}": ${error.message}`)
        return []
      }
    })

    const results = []
    const seenIds = new Set()
    for (const batch of batches) {
      for (const result of batch) {
        if (seenIds.has(result.id)) continue
        seenIds.add(result.id)
        results.push(result)
      }
    }
    if (!results.length) return []

    const picked = pickAnimeResult(results, meta)
    if (!picked) {
      this.logger.debug(`[resolver] AnimeYT sin coincidencia clara para "${meta.title}"`)
      return []
    }

    const anime = picked.result
    const target = meta.type === 'movie' ? 1 : Number(numero)

    let episode = null
    try {
      episode = await this.animeyt.findEpisode(anime.id, target)
    } catch (error) {
      this.logger.debug(`[resolver] AnimeYT episodio ${target} de ${anime.title}: ${error.message}`)
    }
    if (!episode) return []

    let resolved = { players: [], episodeUrl: episode.url }
    try {
      resolved = await this.animeyt.getPlayers(episode.url)
    } catch (error) {
      this.logger.debug(`[resolver] AnimeYT reproductores de ${episode.url}: ${error.message}`)
    }

    const episodeUrl = resolved.episodeUrl || episode.url
    const players = resolved.players || []
    if (!players.length) {
      return [{ name: 'AnimeYT', title: this.buildAnimeYtTitle(target, meta, 'Abrir', ''), externalUrl: episodeUrl }]
    }

    const limit = Math.max(1, Number(this.config.maxStreams) || 1)
    const selected = players.slice(0, limit + 3)
    const collected = []

    const work = mapLimit(selected, 3, async (player, index) => {
      try {
        const host = detectHost(player.url, player.label)
        const label = player.label || 'Enlace'
        const quality = player.quality || ''
        let stream = null

        if (host === 'mega') {
          const token = this.mega.createToken(player.url, `${anime.title}-${target}.mp4`)
          stream = {
            name: 'AnimeYT MEGA',
            title: this.buildAnimeYtTitle(target, meta, 'MEGA', quality),
            url: `${baseUrl}/mega/${token}`,
            behaviorHints: { bingeGroup: 'animeyt-mega' }
          }
        } else if (!isPlayerHost(player.url) && (player.kind === 'video' || /\.(?:mp4|m3u8)(?:[?#]|$)/i.test(player.url))) {
          const type = /\.m3u8(?:[?#]|$)/i.test(player.url) ? 'hls' : 'mp4'
          const token = this.proxy.createToken({
            url: player.url,
            headers: { Referer: episodeUrl },
            name: `${anime.title}-${target}.${type === 'hls' ? 'm3u8' : 'mp4'}`,
            type
          })
          stream = {
            name: `AnimeYT ${label}`,
            title: this.buildAnimeYtTitle(target, meta, label, quality),
            url: `${baseUrl}/proxy/${token}`,
            behaviorHints: { bingeGroup: 'animeyt' }
          }
        } else if (this.extractors) {
          const extracted = await this.extractors.extract({ host, url: player.url, referer: episodeUrl })
          if (!extracted || !extracted.url) return null
          const token = this.proxy.createToken({
            url: extracted.url,
            headers: extracted.headers,
            name: extracted.name,
            type: extracted.type
          })
          stream = {
            name: `AnimeYT ${extracted.label || label}`,
            title: this.buildAnimeYtTitle(target, meta, extracted.label || label, quality),
            url: `${baseUrl}/proxy/${token}`,
            behaviorHints: { bingeGroup: `animeyt-${extracted.host}` }
          }
        }

        if (!stream || !stream.url || seen.has(stream.url)) return null
        seen.add(stream.url)
        collected.push({ index, stream })
        return stream
      } catch (error) {
        this.logger.debug(`[resolver] AnimeYT ${player.label || 'fuente'} no resuelto: ${error.message}`)
        return null
      }
    })

    const deadlineMs = Math.min(Math.max(Number(this.config.requestTimeoutMs) || 15000, 8000), 18000)
    await Promise.race([work.catch(() => {}), sleep(deadlineMs)])

    const ordered = collected.sort((left, right) => left.index - right.index).map((item) => item.stream)
    if (!ordered.length) {
      return [{ name: 'AnimeYT', title: this.buildAnimeYtTitle(target, meta, 'Abrir', ''), externalUrl: episodeUrl }]
    }

    this.logger.info(`[resolver] AnimeYT ${anime.title} ${target} -> ${ordered.length} fuente(s)`)
    return ordered
  }

  buildAnimeAv1Title(numero, meta, label, quality) {
    const firstLine = [`AnimeAV1 ${label}`, quality].filter(Boolean).join(' · ')
    const mapped = meta.type === 'movie'
      ? 'Película'
      : Number(numero) === Number(meta.episode)
        ? `Cap ${numero}`
        : `Cap ${numero} (S${meta.season}E${meta.episode})`
    const secondLine = `${meta.title || 'Anime'} · ${mapped}`
    return [firstLine, secondLine, 'AnimeAV1'].join('\n')
  }

  async buildAnimeAv1Streams({ meta, numero, baseUrl, seenUrls }) {
    if (!this.animeav1 || !this.proxy || this.config.includeAnimeAv1 === false) return []
    if (!meta || !meta.title) return []

    this.logger.info(`[resolver] AnimeAV1 buscando "${meta.title}" ep ${numero}`)

    const seen = seenUrls || new Set()
    const queries = [...new Set(
      [meta.title, ...(meta.aliases || [])]
        .map((title) => String(title || '').replace(/\s+/g, ' ').trim())
        .filter(Boolean)
    )].slice(0, 3)
    if (!queries.length) return []

    // Search animeav1 catalog
    let allResults = []
    for (const query of queries) {
      try {
        const results = await this.animeav1.search(query)
        for (const r of results) {
          if (!allResults.some(existing => existing.id === r.id)) {
            allResults.push(r)
          }
        }
      } catch (error) {
        this.logger.debug(`[resolver] AnimeAV1 búsqueda fallida "${query}": ${error.message}`)
      }
    }
    if (!allResults.length) return []

    const picked = pickAnimeResultAv1(allResults, meta)
    if (!picked) {
      this.logger.debug(`[resolver] AnimeAV1 sin coincidencia clara para "${meta.title}"`)
      return []
    }

    const anime = picked.result
    this.logger.info(`[resolver] AnimeAV1 seleccionado: ${anime.title} (${anime.slug})`)
    
    // Get full anime data with episodes
    let fullAnime = null
    try {
      fullAnime = await this.animeav1.getAnime(anime.slug)
    } catch (error) {
      this.logger.debug(`[resolver] AnimeAV1 ficha ${anime.slug}: ${error.message}`)
    }
    if (!fullAnime) {
      this.logger.debug(`[resolver] AnimeAV1 ficha no encontrada para ${anime.slug}`)
      return []
    }

    // Find the target episode
    let episode = null
    try {
      // Don't filter by targetSeason - AnimeAV1 may have different season numbering
      this.logger.debug(`[resolver] AnimeAV1 buscando episodio ${numero} en ${fullAnime.title} (${fullAnime.episodes.length} episodios)`)
      episode = await this.animeav1.findEpisode(fullAnime, Number(numero), null)
    } catch (error) {
      this.logger.debug(`[resolver] AnimeAV1 episodio ${numero} de ${anime.title}: ${error.message}`)
    }
    if (!episode) {
      this.logger.debug(`[resolver] AnimeAV1 episodio ${numero} no encontrado en ${anime.title}`)
      return []
    }
    this.logger.info(`[resolver] AnimeAV1 episodio encontrado: ${episode.numero} (S${episode.season})`)
    
    // Get embeds and downloads for this episode
    let episodeData = { embeds: [], downloads: [] }
    try {
      episodeData = await this.animeav1.getEpisode(anime.slug, episode.numero)
      this.logger.info(`[resolver] AnimeAV1 fuentes: ${episodeData.embeds.length} embeds, ${episodeData.downloads.length} downloads`)
    } catch (error) {
      this.logger.debug(`[resolver] AnimeAV1 fuentes episodio ${episode.url}: ${error.message}`)
    }

    const allSources = [...(episodeData.embeds || []), ...(episodeData.downloads || [])]
    if (!allSources.length) {
      this.logger.debug(`[resolver] AnimeAV1 sin fuentes reproducibles para ${anime.title} ${episode.numero}`)
      return [{ name: 'AnimeAV1', title: this.buildAnimeAv1Title(episode.numero, meta, 'Abrir', ''), externalUrl: episode.url }]
    }
    this.logger.info(`[resolver] AnimeAV1 procesando ${allSources.length} fuentes totales`)

    const limit = Math.max(1, Number(this.config.maxStreams) || 1)
    const selected = allSources.slice(0, limit + 3)
    const collected = []

    const work = mapLimit(selected, 3, async (source, index) => {
      try {
        const host = detectHost(source.url, source.server)
        const label = source.server || 'Enlace'
        const quality = '' // animeav1 doesn't provide quality in the API
        let stream = null

        if (host === 'mega') {
          const token = this.mega.createToken(source.url, `${anime.title}-${episode.numero}.mp4`)
          stream = {
            name: 'AnimeAV1 MEGA',
            title: this.buildAnimeAv1Title(episode.numero, meta, 'MEGA', quality),
            url: `${baseUrl}/mega/${token}`,
            behaviorHints: { bingeGroup: 'animeav1-mega' }
          }
        } else if (!isPlayerHostAv1(source.url) && (/\.(?:mp4|m3u8)(?:[?#]|$)/i.test(source.url))) {
          const type = /\.m3u8(?:[?#]|$)/i.test(source.url) ? 'hls' : 'mp4'
          const token = this.proxy.createToken({
            url: source.url,
            headers: { Referer: episode.url },
            name: `${anime.title}-${episode.numero}.${type === 'hls' ? 'm3u8' : 'mp4'}`,
            type
          })
          stream = {
            name: `AnimeAV1 ${label}`,
            title: this.buildAnimeAv1Title(episode.numero, meta, label, quality),
            url: `${baseUrl}/proxy/${token}`,
            behaviorHints: { bingeGroup: 'animeav1' }
          }
        } else if (this.extractors) {
          const extracted = await this.extractors.extract({ host, url: source.url, referer: episode.url })
          if (!extracted || !extracted.url) return null
          const token = this.proxy.createToken({
            url: extracted.url,
            headers: extracted.headers,
            name: extracted.name,
            type: extracted.type
          })
          stream = {
            name: `AnimeAV1 ${extracted.label || label}`,
            title: this.buildAnimeAv1Title(episode.numero, meta, extracted.label || label, quality),
            url: `${baseUrl}/proxy/${token}`,
            behaviorHints: { bingeGroup: `animeav1-${extracted.host}` }
          }
        }

        if (!stream || !stream.url || seen.has(stream.url)) return null
        seen.add(stream.url)
        collected.push({ index, stream })
        return stream
      } catch (error) {
        this.logger.debug(`[resolver] AnimeAV1 ${source.server || 'fuente'} no resuelto: ${error.message}`)
        return null
      }
    })

    const deadlineMs = Math.min(Math.max(Number(this.config.requestTimeoutMs) || 15000, 8000), 18000)
    await Promise.race([work.catch(() => {}), sleep(deadlineMs)])

    const ordered = collected.sort((left, right) => left.index - right.index).map((item) => item.stream)
    if (!ordered.length) {
      return [{ name: 'AnimeAV1', title: this.buildAnimeAv1Title(episode.numero, meta, 'Abrir', ''), externalUrl: episode.url }]
    }

    this.logger.info(`[resolver] AnimeAV1 ${anime.title} ${episode.numero} -> ${ordered.length} fuente(s)`)
    return ordered
  }

  async resolveCatalogItem({ type, parsed, baseUrl, debug = false }) {
    const startedAt = Date.now()
    const slug = parsed.base.slice('katanime:'.length)
    if (!slug) {
      return { streams: [], debug: debug ? { error: 'slug vacio' } : undefined }
    }
    if (type === 'series' && !parsed.episode) {
      return { streams: [], debug: debug ? { error: 'faltan temporada o episodio' } : undefined }
    }

    const anime = await this.katanime.probeSlug(slug)
    if (!anime) {
      return {
        streams: [],
        debug: debug ? { id: parsed.base, type, slug, error: 'anime no encontrado en Katanime' } : undefined
      }
    }

    const numero = type === 'movie' ? 1 : Number(parsed.episode)
    const meta = {
      type,
      title: anime.title,
      aliases: [anime.title, ...(anime.altTitles || [])].filter(Boolean),
      year: anime.year || null,
      season: type === 'series' ? (parsed.season || 1) : null,
      episode: numero,
      episodeTitle: '',
      seasons: {},
      totalEpisodes: 0,
      maxSeason: null,
      source: 'katanime'
    }

    const candidate = {
      title: anime.title,
      slug,
      url: anime.url,
      type: anime.type,
      year: anime.year,
      source: 'catalog',
      seasonInfo: extractSeasonInfo(anime.title)
    }

    const ytStreamPromise = this.buildAnimeYtStreams({
      meta,
      numero,
      baseUrl,
      seenUrls: new Set()
    }).catch((error) => {
      this.logger.debug(`[resolver] AnimeYT fallido para ${parsed.base}: ${error.message}`)
      return []
    })

    const av1StreamPromise = this.buildAnimeAv1Streams({
      meta,
      numero,
      baseUrl,
      seenUrls: new Set()
    }).catch((error) => {
      this.logger.debug(`[resolver] AnimeAV1 fallido para ${parsed.base}: ${error.message}`)
      return []
    })

    const found = await this.buildEpisodeStreams({
      candidate,
      numero,
      meta,
      baseUrl,
      seenMega: new Set(),
      externalFallback: { url: null }
    })
    const ytStreams = await ytStreamPromise
    const av1Streams = await av1StreamPromise

    const streams = []
    const dedupe = new Set()
    for (const stream of [...av1Streams, ...ytStreams, ...found]) {
      if (!stream) continue
      const key = stream.url || stream.externalUrl || `${stream.name}:${stream.title}`
      if (dedupe.has(key)) continue
      dedupe.add(key)
      streams.push(stream)
    }

    if (!streams.length && this.config.includeWebFallback) {
      streams.push({
        name: 'Katanime',
        title: 'Abrir en katanime.net (sin Mega disponible)',
        externalUrl: candidate.url
      })
    }

    const elapsed = Date.now() - startedAt
    this.logger.info(`[resolver] ${type} ${parsed.base}${type === 'series' ? ` E${numero}` : ''} -> ${streams.length} fuente(s) en ${elapsed}ms (catalogo)`)

    return {
      streams: streams.slice(0, this.config.maxStreams),
      debug: debug
        ? {
            id: parsed.base,
            type,
            slug,
            meta: {
              title: anime.title,
              year: anime.year,
              season: meta.season,
              episode: meta.episode,
              source: 'katanime'
            },
            elapsedMs: elapsed
          }
        : undefined
    }
  }

  async resolve({ type, id, baseUrl, debug = false }) {
    const startedAt = Date.now()
    const parsed = parseMediaId(id)
    if (!parsed) return { streams: [], debug: debug ? { error: 'id invalido' } : undefined }
    if (type !== 'series' && type !== 'movie') {
      return { streams: [], debug: debug ? { error: `tipo no soportado: ${type}` } : undefined }
    }
    if (parsed.prefix === 'katanime') {
      return this.resolveCatalogItem({ type, parsed, baseUrl, debug })
    }
    if (type === 'series' && (!parsed.season || !parsed.episode)) {
      return { streams: [], debug: debug ? { error: 'faltan temporada o episodio' } : undefined }
    }

    const meta = await this.meta.resolve({
      type,
      base: parsed.base,
      season: parsed.season,
      episode: parsed.episode
    })

    if (!meta) {
      this.logger.info(`[resolver] ${type} ${id}: sin metadatos`)
      return { streams: [], debug: debug ? { id, type, error: 'sin metadatos' } : undefined }
    }

    const ytStreamPromise = this.buildAnimeYtStreams({
      meta,
      numero: type === 'movie' ? 1 : Number(meta.episode),
      baseUrl,
      seenUrls: new Set()
    }).catch((error) => {
      this.logger.debug(`[resolver] AnimeYT fallido para ${id}: ${error.message}`)
      return []
    })

    const av1StreamPromise = this.buildAnimeAv1Streams({
      meta,
      numero: type === 'movie' ? 1 : Number(meta.episode),
      baseUrl,
      seenUrls: new Set()
    }).catch((error) => {
      this.logger.debug(`[resolver] AnimeAV1 fallido para ${id}: ${error.message}`)
      return []
    })

    const candidates = await this.buildCandidates(meta)
    let ranked = rankCandidates(candidates, meta).slice(0, this.config.maxCandidates)

    await mapLimit(ranked, 2, async (candidate) => {
      try {
        const info = await this.katanime.getEpisodeInfo(candidate.url)
        candidate.total = info.total
      } catch (error) {
        candidate.total = null
        candidate.totalError = error.message
      }
    })

    for (const candidate of ranked) {
      candidate.score = applyEpisodeCountScore(candidate, meta)
    }
    ranked.sort((a, b) => b.score - a.score)
    ranked = ranked.filter((candidate) => !looksLikeEarlierSeason(candidate, meta))
    attachPartOffsets(ranked)

    if (ranked.length > 1) {
      const bestScore = ranked[0].score
      ranked = ranked.filter((candidate) => bestScore - candidate.score <= 0.3)
    }

    const streams = []
    const seenMega = new Set()
    const externalFallback = { url: null }

    for (const candidate of ranked) {
      const numbers = episodeNumbers(candidate, meta)
      if (!numbers.length) continue

      for (const numero of numbers) {
        if (streams.length >= this.config.maxStreams) break

        const found = await this.buildEpisodeStreams({
          candidate,
          numero,
          meta,
          baseUrl,
          seenMega,
          externalFallback
        })

        if (found.length) {
          streams.push(...found)
          break
        }
      }

      if (streams.length >= this.config.maxStreams) break
    }

    const ytStreams = await ytStreamPromise
    const av1Streams = await av1StreamPromise

    const combined = []
    const dedupe = new Set()
    for (const stream of [...av1Streams, ...ytStreams, ...streams]) {
      if (!stream) continue
      const key = stream.url || stream.externalUrl || `${stream.name}:${stream.title}`
      if (dedupe.has(key)) continue
      dedupe.add(key)
      combined.push(stream)
    }

    if (!combined.length && this.config.includeWebFallback && externalFallback.url) {
      combined.push({
        name: 'Katanime',
        title: 'Abrir en katanime.net (sin Mega disponible)',
        externalUrl: externalFallback.url
      })
    }

    const elapsed = Date.now() - startedAt
    this.logger.info(`[resolver] ${type} ${id} -> ${combined.length} fuente(s) en ${elapsed}ms (${meta.title}${meta.season ? ` S${meta.season}E${meta.episode}` : ''})`)

    return {
      streams: combined.slice(0, this.config.maxStreams),
      debug: debug
        ? {
            id,
            type,
            meta: {
              title: meta.title,
              year: meta.year,
              season: meta.season,
              episode: meta.episode,
              aliases: meta.aliases,
              seasons: meta.seasons,
              totalEpisodes: meta.totalEpisodes,
              source: meta.source
            },
            candidates: ranked.map((candidate) => ({
              title: candidate.title,
              slug: candidate.slug,
              url: candidate.url,
              score: Number(candidate.score.toFixed(3)),
              total: candidate.total ?? null,
              season: candidate.candidateSeason,
              numbers: episodeNumbers(candidate, meta),
              source: candidate.source
            })),
            elapsedMs: elapsed
          }
        : undefined
    }
  }
}

module.exports = {
  StreamResolver,
  attachPartOffsets,
  buildQueries,
  buildSlugProbes,
  mergeCandidates,
  parseMediaId,
  uniqueTitles
}
