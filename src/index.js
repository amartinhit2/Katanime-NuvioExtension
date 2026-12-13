'use strict'

const http = require('http')
const crypto = require('crypto')
const path = require('path')
const { TtlCache } = require('./cache')
const { KatanimeCatalog, parseCatalogExtra, slugFromCatalogId } = require('./catalog')
const { loadConfig } = require('./config')
const { AnimeYTClient } = require('./animeyt')
const { AnimeAV1Client } = require('./animeav1')
const { Guard, clientIp } = require('./guard')
const { HttpClient } = require('./http')
const { KatanimeClient } = require('./katanime')
const { createLogger } = require('./logger')
const { buildManifest } = require('./manifest')
const { MegaService } = require('./mega')
const { MetaResolver } = require('./meta')
const { ExtractorService } = require('./extractors')
const { ProxyService } = require('./proxy')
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
  // Los extractores no deben reintentar en cadena: un host caido alargaria
  // demasiado la respuesta de /stream. Cada extractor tiene su propio timeout.
  const extractorHttp = new HttpClient({
    userAgent: config.katanime.userAgent,
    language: config.language,
    timeoutMs: Math.min(config.requestTimeoutMs, 12000),
    retries: 0,
    logger
  })
  const katanime = new KatanimeClient({ config, http: httpClient, cache, logger })
  const animeyt = new AnimeYTClient({ config, http: httpClient, cache, logger })
  const animeav1 = new AnimeAV1Client({ config, http: httpClient, cache, logger })
  const meta = new MetaResolver({ config, cache, logger })
  const mega = new MegaService({ config, cache, logger })
  const catalog = new KatanimeCatalog({ config, http: httpClient, cache, logger, katanime })
  const extractors = new ExtractorService({ config, http: extractorHttp, cache, logger })
  const proxy = new ProxyService({ config, cache, logger })
  const resolver = new StreamResolver({ config, cache, logger, meta, katanime, animeyt, animeav1, mega, extractors, proxy })
  const guard = new Guard({ config, logger })

  return { cache, http: httpClient, katanime, animeyt, animeav1, meta, mega, catalog, extractors, proxy, resolver, guard }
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

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    ...corsHeaders(),
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex',
    ...extraHeaders
  })
  res.end(body)
}

function sendText(res, status, message, extraHeaders = {}) {
  const body = String(message)
  res.writeHead(status, {
    ...corsHeaders(),
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders
  })
  res.end(body)
}

function rateHeaders(gate) {
  const headers = {}
  if (!gate || !gate.limit) return headers
  headers['X-RateLimit-Limit'] = String(gate.limit)
  headers['X-RateLimit-Remaining'] = String(Math.max(0, Number(gate.remaining) || 0))
  if (!gate.allowed && gate.retryAfterSeconds) {
    headers['Retry-After'] = String(gate.retryAfterSeconds)
  }
  return headers
}

// Los clientes de Stremio/Nuvio toleran mal los errores HTTP en catalog/meta/
// stream, asi que cuando se supera el limite devolvemos un resultado vacio.
// El coste para el servidor es minimo y el addon no queda "roto".
function sendAddonEmpty(res, payload, gate) {
  sendJson(res, 200, payload, rateHeaders(gate))
}

function sendTooManyRequests(res, message, retryAfterSeconds) {
  const headers = { 'Retry-After': String(Math.max(1, Number(retryAfterSeconds) || 1)) }
  sendText(res, 429, message, headers)
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left))
  const b = Buffer.from(String(right))
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

function adminAllowed(req, requestUrl, config) {
  if (!config.adminToken) return false
  const header = String(req.headers.authorization || '')
  const bearer = /^Bearer\s+(.+)$/i.exec(header)
  const provided = String(requestUrl.searchParams.get('token') || '') || (bearer ? bearer[1].trim() : '')
  if (!provided) return false
  return safeEqual(provided, config.adminToken)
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
  if (!appServices.guard) appServices.guard = new Guard({ config, logger })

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

    const ip = clientIp(req, { trustProxy: config.limits.trustProxy })
    const guard = appServices.guard

    if (pathname === '/') {
      const gate = guard.check('page', ip)
      if (!gate.allowed) {
        sendTooManyRequests(res, 'Demasiadas peticiones. Intentalo de nuevo en unos segundos.', gate.retryAfterSeconds)
        return
      }
      const html = renderLanding({
        config,
        manifestUrl: `${baseUrl}/manifest.json`,
        packageJson,
        running: true,
        publicMode: config.publicMode,
        stats: guard.stats()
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

    if (pathname === '/robots.txt') {
      const body = [
        'User-agent: *',
        'Allow: /$',
        'Disallow: /catalog/',
        'Disallow: /meta/',
        'Disallow: /stream/',
        'Disallow: /mega/',
        'Disallow: /proxy/',
        'Disallow: /api/',
        ''
      ].join('\n')
      res.writeHead(200, {
        ...corsHeaders(),
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'public, max-age=86400'
      })
      res.end(req.method === 'HEAD' ? undefined : body)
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
      const gate = guard.check('page', ip)
      if (!gate.allowed) {
        sendTooManyRequests(res, 'Demasiadas peticiones. Intentalo de nuevo en unos segundos.', gate.retryAfterSeconds)
        return
      }
      sendJson(res, 200, buildManifest(baseUrl, packageJson))
      return
    }

    if (pathname === '/health') {
      const gate = guard.check('page', ip)
      if (!gate.allowed) {
        sendTooManyRequests(res, 'Demasiadas peticiones. Intentalo de nuevo en unos segundos.', gate.retryAfterSeconds)
        return
      }
      const stats = guard.stats()
      const verbose = adminAllowed(req, requestUrl, config)
      const payload = {
        ok: true,
        name: packageJson.name,
        version: packageJson.version,
        uptimeSeconds: Math.round(process.uptime()),
        streams: {
          active: stats.activeStreams,
          max: stats.maxConcurrentStreams
        },
        trafficToday: {
          usedMb: Math.round(stats.traffic.totalBytes / 1024 / 1024),
          limitGb: stats.traffic.globalLimitBytes
            ? Math.round(stats.traffic.globalLimitBytes / 1024 / 1024 / 1024)
            : 0
        },
        limitsEnabled: stats.enabled
      }

      if (verbose) {
        payload.node = process.version
        payload.memoryMb = Math.round(process.memoryUsage().rss / 1024 / 1024)
        payload.publicUrl = config.publicUrl || null
        payload.publicMode = config.publicMode
        payload.tmdb = Boolean(config.tmdbApiKey)
        payload.maxStreams = config.maxStreams
        payload.maxEpisodePages = config.maxEpisodePages
        payload.activeJobs = stats.activeJobs
        payload.blocked = stats.blocked
        payload.clientIp = ip
        payload.forwardedFor = String(req.headers['x-forwarded-for'] || '') || null
      }

      sendJson(res, 200, payload)
      return
    }

    if (pathname.startsWith('/mega/')) {
      const token = pathname.slice('/mega/'.length).replace(/\/+$/g, '')
      if (!token) {
        sendText(res, 400, 'Falta el token')
        return
      }

      const gate = guard.check('mega', ip)
      if (!gate.allowed) {
        sendTooManyRequests(res, 'Demasiadas peticiones al reproductor. Espera unos segundos.', gate.retryAfterSeconds)
        return
      }

      const lease = guard.beginStream(ip)
      if (!lease.ok) {
        if (lease.reason === 'bandwidth') {
          sendTooManyRequests(
            res,
            lease.scope === 'ip'
              ? 'Has alcanzado el limite diario de trafico para tu conexion. Vuelve manana o cambia de red.'
              : 'El servidor ha alcanzado su limite diario de trafico. Vuelve manana.',
            3600
          )
        } else {
          sendTooManyRequests(res, 'Hay demasiadas reproducciones activas. Espera unos segundos.', 5)
        }
        return
      }

      try {
        await appServices.mega.proxy(req, res, token, {
          onBytes: (amount) => guard.addBytes(ip, amount)
        })
      } finally {
        lease.release()
      }
      return
    }

    if (pathname.startsWith('/proxy/')) {
      const token = pathname.slice('/proxy/'.length).replace(/\/+$/g, '')
      if (!token) {
        sendText(res, 400, 'Falta el token')
        return
      }

      const gate = guard.check('proxy', ip)
      if (!gate.allowed) {
        sendTooManyRequests(res, 'Demasiadas peticiones al reproductor. Espera unos segundos.', gate.retryAfterSeconds)
        return
      }

      // El proxy sirve listas HLS y segmentos: no reservamos una conexion de
      // streaming por peticion para no romper la reproduccion por partes.
      const budget = guard.canProxy(ip)
      if (!budget.ok) {
        sendTooManyRequests(
          res,
          budget.scope === 'ip'
            ? 'Has alcanzado el limite diario de trafico para tu conexion. Vuelve manana o cambia de red.'
            : 'El servidor ha alcanzado su limite diario de trafico. Vuelve manana.',
          3600
        )
        return
      }

      await appServices.proxy.proxy(req, res, token, {
        onBytes: (amount) => guard.addBytes(ip, amount)
      })
      return
    }

    const catalogMatch = /^\/catalog\/(series|movie)\/([^/]+?)(?:\/(.+))?\.json$/i.exec(pathname)

    if (catalogMatch) {
      const type = catalogMatch[1].toLowerCase()
      const catalogId = catalogMatch[2]

      const gate = guard.check('catalog', ip)
      if (!gate.allowed) {
        sendAddonEmpty(res, { metas: [] }, gate)
        return
      }

      const extra = parseCatalogExtra(catalogMatch[3], requestUrl.searchParams)
      let search = String(extra.search || '').replace(/\s+/g, ' ').trim()
      if (search.length > config.limits.maxSearchLength) {
        search = search.slice(0, config.limits.maxSearchLength)
      }
      if (search && search.length < config.limits.minSearchLength) {
        sendJson(res, 200, { metas: [] }, rateHeaders(gate))
        return
      }
      const skip = Math.min(config.limits.maxSkip, Math.max(0, Number(extra.skip) || 0))

      const job = await guard.beginJob()
      if (!job) {
        sendAddonEmpty(res, { metas: [] }, gate)
        return
      }

      try {
        const metas = search
          ? await appServices.catalog.search({ type, query: search, skip })
          : await appServices.catalog.browse({ type, skip })
        sendJson(res, 200, { metas }, rateHeaders(gate))
      } catch (error) {
        logger.error(`[catalog] ${type} ${catalogId}: ${error.message}`)
        sendJson(res, 200, { metas: [] }, rateHeaders(gate))
      } finally {
        guard.endJob(job)
      }
      return
    }

    const metaMatch = /^\/meta\/(series|movie)\/(.+)\.json$/i.exec(pathname) ||
      /^\/meta\/(series|movie)\/(katanime:[^/]+)$/i.exec(pathname)

    if (metaMatch) {
      const type = metaMatch[1].toLowerCase()
      const id = metaMatch[2]
      const slug = slugFromCatalogId(id)

      const gate = guard.check('meta', ip)
      if (!gate.allowed) {
        sendAddonEmpty(res, { meta: null }, gate)
        return
      }

      if (!slug || !/^[a-z0-9][a-z0-9-]{0,199}$/i.test(slug)) {
        sendJson(res, 200, { meta: null }, rateHeaders(gate))
        return
      }

      const job = await guard.beginJob()
      if (!job) {
        sendAddonEmpty(res, { meta: null }, gate)
        return
      }

      try {
        const meta = await withTimeout(
          appServices.catalog.getMeta({ type, slug }),
          Math.max(config.requestTimeoutMs * 6, 90000),
          'Tiempo de espera agotado cargando la ficha del anime'
        )
        sendJson(res, 200, { meta }, rateHeaders(gate))
      } catch (error) {
        logger.error(`[meta] ${type} ${id}: ${error.message}`)
        sendJson(res, 200, { meta: null }, rateHeaders(gate))
      } finally {
        guard.endJob(job)
      }
      return
    }

    const streamMatch = /^\/stream\/(series|movie)\/(.+)\.json$/i.exec(pathname) ||
      /^\/stream\/(series|movie)\/([^/]+)$/i.exec(pathname)

    if (streamMatch) {
      const type = streamMatch[1].toLowerCase()
      const id = streamMatch[2]

      const gate = guard.check('stream', ip)
      if (!gate.allowed) {
        sendAddonEmpty(res, { streams: [] }, gate)
        return
      }

      if (!id || id.length > 300) {
        sendJson(res, 200, { streams: [] }, rateHeaders(gate))
        return
      }

      const job = await guard.beginJob()
      if (!job) {
        sendAddonEmpty(res, { streams: [] }, gate)
        return
      }

      try {
        const result = await withTimeout(
          appServices.resolver.resolve({ type, id, baseUrl }),
          Math.max(config.requestTimeoutMs * 3, 45000),
          'Tiempo de espera agotado resolviendo el episodio'
        )
        sendJson(res, 200, { streams: result.streams }, rateHeaders(gate))
      } catch (error) {
        logger.error(`[stream] ${type} ${id}: ${error.message}`)
        sendJson(res, 200, { streams: [] }, rateHeaders(gate))
      } finally {
        guard.endJob(job)
      }
      return
    }

    if (pathname === '/api/resolve' || pathname === '/api/test') {
      const allowed = adminAllowed(req, requestUrl, config) || (!config.adminToken && !config.publicMode)
      if (!allowed) {
        sendJson(res, 404, { error: 'Ruta no encontrada' })
        return
      }
      const gate = guard.check('api', ip)
      if (!gate.allowed) {
        sendTooManyRequests(res, 'Demasiadas peticiones a la API de pruebas.', gate.retryAfterSeconds)
        return
      }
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
  server.requestTimeout = 30000
  server.headersTimeout = 20000
  server.keepAliveTimeout = 5000
  server.maxHeadersCount = 64
  server.maxConnections = config.limits.maxConnections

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
    try {
      services.guard.flush()
    } catch {
      // Si falla el guardado del consumo no bloqueamos el apagado.
    }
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
