'use strict'

const http = require('http')
const path = require('path')
const { TtlCache } = require('./cache')
const { KatanimeCatalog, parseCatalogExtra, slugFromCatalogId } = require('./catalog')
const { loadConfig } = require('./config')
const { HttpClient } = require('./http')
const { KatanimeClient } = require('./katanime')
const { createLogger } = require('./logger')
const { buildManifest } = require('./manifest')
const { MegaService } = require('./mega')
const { MetaResolver } = require('./meta')
const { StreamResolver, buildSlugProbes, buildQueries, mergeCandidates } = require('./resolver')
const {
  applyEpisodeCountScore,
  episodeNumbers,
  rankCandidates
} = require('./matcher')
const { baseUrlFromRequest, isAbortError, mapLimit, sanitizeHost } = require('./util')
const { LOGO_SVG, localAddresses, renderLanding } = require('./web')

const packageJson = require(path.join(__dirname, '..', 'package.json'))

function createServices(config, logger) {
  const cache = new TtlCache({ max: 4000, logger })
  const httpClient = new HttpClient({
    userAgent: config.katanime.userAgent,
    language: config.language,
    timeoutMs: config.requestTimeoutMs,
    logger
  })
  const katanime = new KatanimeClient({ config, http: httpClient, cache, logger })
  const meta = new MetaResolver({ config, cache, logger })
  const mega = new MegaService({ config, cache, logger })
  const catalog = new KatanimeCatalog({ config, http: httpClient, cache, logger, katanime })
  const resolver = new StreamResolver({ config, cache, logger, meta, katanime, mega })

  return { cache, http: httpClient, katanime, meta, mega, catalog, resolver }
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Range, Content-Type, Accept, Origin, Authorization',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Type, Content-Disposition',
    'Access-Control-Max-Age': '86400'
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    ...corsHeaders(),
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  })
  res.end(body)
}

function sendText(res, status, message) {
  const body = String(message)
  res.writeHead(status, {
    ...corsHeaders(),
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  })
  res.end(body)
}

function withTimeout(promise, milliseconds, message) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), milliseconds)
    if (typeof timer.unref === 'function') timer.unref()
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

async function runApiTest(services, { title, season, episode, type }) {
  const fakeMeta = {
    type,
    title,
    aliases: [title],
    year: null,
    season: type === 'series' ? season : null,
    episode: type === 'movie' ? 1 : episode,
    seasons: {},
    totalEpisodes: 0,
    maxSeason: null
  }

  // Igual que en una peticion real, completa el titulo con romaji y sinonimos
  // para que "Attack on Titan" tambien encuentre "Shingeki no Kyojin".
  try {
    await withTimeout(services.meta.enrichAliases(fakeMeta), 8000, 'Tiempo de espera agotado buscando titulos alternos')
  } catch {
    // El endpoint de prueba sigue funcionando aunque no haya enriquecimiento.
  }

  const candidates = await services.resolver.buildCandidates(fakeMeta)
  let ranked = rankCandidates(candidates, fakeMeta).slice(0, 12)

  await mapLimit(ranked, 2, async (candidate) => {
    try {
      const info = await services.katanime.getEpisodeInfo(candidate.url)
      candidate.total = info.total
    } catch (error) {
      candidate.total = null
      candidate.totalError = error.message
    }
  })

  for (const candidate of ranked) candidate.score = applyEpisodeCountScore(candidate, fakeMeta)
  ranked.sort((a, b) => b.score - a.score)

  return {
    title,
    type,
    season,
    episode,
    aliases: fakeMeta.aliases,
    queries: buildQueries(fakeMeta),
    slugProbes: buildSlugProbes(fakeMeta),
    candidates: ranked.map((candidate) => ({
      title: candidate.title,
      slug: candidate.slug,
      url: candidate.url,
      type: candidate.type,
      year: candidate.year,
      score: Number(candidate.score.toFixed(3)),
      total: candidate.total ?? null,
      numbers: episodeNumbers(candidate, fakeMeta),
      source: candidate.source
    }))
  }
}

function createServer({ config, logger, services }) {
  const appServices = services || createServices(config, logger)

  const handle = async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders())
      res.end()
      return
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendText(res, 405, 'Metodo no permitido')
      return
    }

    const baseUrl = baseUrlFromRequest(req, config)
    const requestUrl = new URL(req.url, `http://${sanitizeHost(req.headers.host, 'localhost')}`)
    let pathname = requestUrl.pathname
    try {
      pathname = decodeURIComponent(pathname)
    } catch {
      // Si el path tiene un porcentaje invalido, lo usamos tal cual.
    }

    if (pathname === '/') {
      const html = renderLanding({
        config,
        manifestUrl: `${baseUrl}/manifest.json`,
        packageJson,
        running: true
      })
      res.writeHead(200, {
        ...corsHeaders(),
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      })
      res.end(req.method === 'HEAD' ? undefined : html)
      return
    }

    if (pathname === '/logo.svg') {
      res.writeHead(200, {
        ...corsHeaders(),
        'Content-Type': 'image/svg+xml; charset=utf-8',
        'Cache-Control': 'public, max-age=86400'
      })
      res.end(req.method === 'HEAD' ? undefined : LOGO_SVG)
      return
    }

    if (pathname === '/favicon.ico') {
      res.writeHead(204, corsHeaders())
      res.end()
      return
    }

    if (pathname === '/manifest.json') {
      sendJson(res, 200, buildManifest(baseUrl, packageJson))
      return
    }

    if (pathname === '/health') {
      sendJson(res, 200, {
        ok: true,
        name: packageJson.name,
        version: packageJson.version,
        node: process.version,
        uptimeSeconds: Math.round(process.uptime()),
        memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
        publicUrl: config.publicUrl || null,
        tmdb: Boolean(config.tmdbApiKey),
        maxStreams: config.maxStreams,
        maxEpisodePages: config.maxEpisodePages,
        catalog: true
      })
      return
    }

    if (pathname.startsWith('/mega/')) {
      const token = pathname.slice('/mega/'.length).replace(/\/+$/g, '')
      if (!token) {
        sendText(res, 400, 'Falta el token')
        return
      }
      await appServices.mega.proxy(req, res, token)
      return
    }

    const catalogMatch = /^\/catalog\/(series|movie)\/([^/]+?)(?:\/(.+))?\.json$/i.exec(pathname)

    if (catalogMatch) {
      const type = catalogMatch[1].toLowerCase()
      const catalogId = catalogMatch[2]
      const extra = parseCatalogExtra(catalogMatch[3], requestUrl.searchParams)
      const search = String(extra.search || '').replace(/\s+/g, ' ').trim()
      const skip = Math.max(0, Number(extra.skip) || 0)

      try {
        const metas = search
          ? await appServices.catalog.search({ type, query: search, skip })
          : await appServices.catalog.browse({ type, skip })
        sendJson(res, 200, { metas })
      } catch (error) {
        logger.error(`[catalog] ${type} ${catalogId}: ${error.message}`)
        sendJson(res, 200, { metas: [] })
      }
      return
    }

    const metaMatch = /^\/meta\/(series|movie)\/(.+)\.json$/i.exec(pathname) ||
      /^\/meta\/(series|movie)\/(katanime:[^/]+)$/i.exec(pathname)

    if (metaMatch) {
      const type = metaMatch[1].toLowerCase()
      const id = metaMatch[2]
      const slug = slugFromCatalogId(id)

      if (!slug) {
        sendJson(res, 200, { meta: null })
        return
      }

      try {
        const meta = await withTimeout(
          appServices.catalog.getMeta({ type, slug }),
          Math.max(config.requestTimeoutMs * 6, 90000),
          'Tiempo de espera agotado cargando la ficha del anime'
        )
        sendJson(res, 200, { meta })
      } catch (error) {
        logger.error(`[meta] ${type} ${id}: ${error.message}`)
        sendJson(res, 200, { meta: null })
      }
      return
    }

    const streamMatch = /^\/stream\/(series|movie)\/(.+)\.json$/i.exec(pathname) ||
      /^\/stream\/(series|movie)\/([^/]+)$/i.exec(pathname)

    if (streamMatch) {
      const type = streamMatch[1].toLowerCase()
      const id = streamMatch[2]

      try {
        const result = await withTimeout(
          appServices.resolver.resolve({ type, id, baseUrl }),
          Math.max(config.requestTimeoutMs * 3, 45000),
          'Tiempo de espera agotado resolviendo el episodio'
        )
        sendJson(res, 200, { streams: result.streams })
      } catch (error) {
        logger.error(`[stream] ${type} ${id}: ${error.message}`)
        sendJson(res, 200, { streams: [] })
      }
      return
    }

    if (pathname === '/api/resolve') {
      const type = String(requestUrl.searchParams.get('type') || 'series').toLowerCase()
      const id = requestUrl.searchParams.get('id') || ''
      const debug = requestUrl.searchParams.get('debug') !== '0'

      try {
        const result = await withTimeout(
          appServices.resolver.resolve({ type, id, baseUrl, debug }),
          Math.max(config.requestTimeoutMs * 3, 45000),
          'Tiempo de espera agotado resolviendo el episodio'
        )
        sendJson(res, 200, result)
      } catch (error) {
        sendJson(res, 500, { error: error.message })
      }
      return
    }

    if (pathname === '/api/test') {
      const title = String(requestUrl.searchParams.get('title') || '').trim()
      const type = String(requestUrl.searchParams.get('type') || 'series').toLowerCase()
      const season = Number(requestUrl.searchParams.get('season') || 1)
      const episode = Number(requestUrl.searchParams.get('episode') || 1)

      if (!title) {
        sendJson(res, 400, { error: 'Falta el parametro title' })
        return
      }

      try {
        const result = await runApiTest(appServices, { title, season, episode, type })
        sendJson(res, 200, result)
      } catch (error) {
        sendJson(res, 500, { error: error.message })
      }
      return
    }

    sendJson(res, 404, { error: 'Ruta no encontrada' })
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((error) => {
      logger.error(`[server] ${error.stack || error.message}`)
      if (!res.headersSent) sendText(res, 500, 'Error interno del addon')
      else if (!res.destroyed) res.destroy()
    })
  })

  server.timeout = 0
  server.requestTimeout = 0
  server.headersTimeout = 30000
  server.keepAliveTimeout = 10000

  return { server, services: appServices }
}

function start(overrides = {}) {
  const config = loadConfig(overrides)
  const logger = createLogger(config.logLevel || process.env.LOG_LEVEL || 'info')

  // Cuando Nuvio corta la reproduccion, megajs puede rechazar su promesa
  // interna de descarga. No debe tumbar el servidor.
  process.on('unhandledRejection', (reason) => {
    if (isAbortError(reason)) {
      logger.debug('[process] promesa abortada por una desconexion del cliente')
      return
    }
    logger.error(`[process] promesa rechazada sin manejar: ${reason?.stack || reason}`)
  })

  process.on('uncaughtException', (error) => {
    if (isAbortError(error)) {
      logger.debug('[process] excepcion de aborto ignorada')
      return
    }
    logger.error(`[process] excepcion no capturada: ${error?.stack || error}`)
    process.exit(1)
  })

  const { server, services } = createServer({ config, logger })

  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      logger.error(`El puerto ${config.port} ya esta en uso. Cambia "port" en config.json o cierra el otro proceso.`)
    } else {
      logger.error(`Error del servidor: ${error.message}`)
    }
    process.exitCode = 1
  })

  server.listen(config.port, config.host, () => {
    const local = `http://127.0.0.1:${config.port}/manifest.json`
    logger.info(`Katanime Mega v${packageJson.version} iniciado`)
    logger.info(`Manifest local: ${local}`)
    if (config.publicUrl) logger.info(`Manifest publico: ${config.publicUrl}/manifest.json`)
    for (const address of localAddresses(config.port)) {
      logger.info(`Manifest LAN:   ${address}/manifest.json`)
    }
    logger.info(`Pagina de inicio: http://127.0.0.1:${config.port}/`)
  })

  let shuttingDown = false
  const shutdown = (signal) => {
    if (shuttingDown) return
    shuttingDown = true
    logger.info(`Recibido ${signal}, cerrando servidor...`)
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 4000).unref()
  }
  process.once('SIGINT', () => shutdown('SIGINT'))
  process.once('SIGTERM', () => shutdown('SIGTERM'))

  return { server, services, config, logger }
}

if (require.main === module) {
  start()
}

module.exports = {
  createServer,
  createServices,
  runApiTest,
  start,
  withTimeout
}
