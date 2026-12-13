'use strict'

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const DATA_DIR = path.join(ROOT, '.data')
const CONFIG_PATH = path.join(ROOT, 'config.json')

const DEFAULTS = {
  port: 7000,
  host: '0.0.0.0',
  publicUrl: '',
  publicMode: false,
  adminToken: '',
  repoUrl: '',
  contactEmail: '',
  secret: '',
  language: 'es-ES,es;q=0.9',
  maxStreams: 8,
  maxCandidates: 5,
  maxSearchQueries: 5,
  maxSlugProbes: 5,
  maxEpisodePages: 60,
  tokenTtlHours: 12,
  proxyTokenTtlHours: 12,
  proxyDnsCacheMs: 300000,
  enrichAliases: true,
  includeWebFallback: true,
  includeAnimeYt: true,
  includeAnimeAv1: true,
  verifyMegaFiles: true,
  requestTimeoutMs: 15000,
  tmdbApiKey: '',
  katanime: {
    baseUrl: 'https://katanime.net',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
  },
  animeyt: {
    baseUrl: 'https://animeyt.cc'
  },
  animeav1: {
    baseUrl: 'https://animeav1.com'
  },
  mega: {
    maxConnections: 1,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
  },
  limits: {
    enabled: true,
    trustProxy: true,
    catalogPerMinute: 60,
    metaPerMinute: 30,
    streamPerMinute: 40,
    megaPerMinute: 120,
    proxyPerMinute: 1200,
    apiPerMinute: 10,
    pagePerMinute: 120,
    globalPerMinute: 600,
    maxConcurrentJobs: 6,
    jobWaitMs: 1500,
    maxConcurrentStreamsGlobal: 8,
    maxConcurrentStreamsPerIp: 3,
    maxConnections: 200,
    dailyBandwidthGb: 60,
    perIpDailyBandwidthGb: 20,
    maxSearchLength: 64,
    minSearchLength: 2,
    maxSkip: 1000
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function deepMerge(base, override) {
  if (!isPlainObject(override)) return base
  const result = { ...base }
  for (const [key, value] of Object.entries(override)) {
    if (isPlainObject(value) && isPlainObject(result[key])) {
      result[key] = deepMerge(result[key], value)
    } else if (value !== undefined) {
      result[key] = value
    }
  }
  return result
}

function readJsonFile(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw new Error(`No se pudo leer ${filePath}: ${error.message}`)
  }
}

function persistSecret() {
  fs.mkdirSync(DATA_DIR, { recursive: true })
  const secretPath = path.join(DATA_DIR, 'secret')
  try {
    const existing = fs.readFileSync(secretPath, 'utf8').trim()
    if (existing.length >= 32) return existing
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }

  const secret = crypto.randomBytes(32).toString('hex')
  fs.writeFileSync(secretPath, `${secret}\n`, { mode: 0o600 })
  try {
    fs.chmodSync(secretPath, 0o600)
  } catch {
    // En Windows chmod es limitado; no es un error fatal.
  }
  return secret
}

function clampNumber(value, min, max, fallback) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}

function loadConfig(overrides = {}) {
  const fromFile = readJsonFile(CONFIG_PATH) || {}
  let config = deepMerge(DEFAULTS, fromFile)
  config = deepMerge(config, overrides)

  const env = process.env
  if (!config.limits || typeof config.limits !== 'object') config.limits = {}
  if (env.PORT) config.port = env.PORT
  if (env.HOST) config.host = env.HOST
  if (env.PUBLIC_URL) config.publicUrl = env.PUBLIC_URL
  if (env.PUBLIC_MODE) config.publicMode = /^(1|true|yes|si|on)$/i.test(String(env.PUBLIC_MODE).trim())
  if (env.SECRET) config.secret = env.SECRET
  if (env.ADMIN_TOKEN) config.adminToken = env.ADMIN_TOKEN
  if (env.REPO_URL) config.repoUrl = env.REPO_URL
  if (env.CONTACT_EMAIL) config.contactEmail = env.CONTACT_EMAIL
  if (env.DAILY_BANDWIDTH_GB) config.limits.dailyBandwidthGb = env.DAILY_BANDWIDTH_GB
  if (env.PER_IP_DAILY_BANDWIDTH_GB) config.limits.perIpDailyBandwidthGb = env.PER_IP_DAILY_BANDWIDTH_GB
  if (env.MAX_CONCURRENT_STREAMS) config.limits.maxConcurrentStreamsGlobal = env.MAX_CONCURRENT_STREAMS
  if (env.RATE_LIMIT_DISABLED) config.limits.enabled = false
  if (env.TMDB_API_KEY) config.tmdbApiKey = env.TMDB_API_KEY
  if (env.LOG_LEVEL) config.logLevel = env.LOG_LEVEL

  const explicitPublicMode = Boolean(env.PUBLIC_MODE) ||
    Object.prototype.hasOwnProperty.call(fromFile, 'publicMode') ||
    Object.prototype.hasOwnProperty.call(overrides, 'publicMode')

  config.port = clampNumber(config.port, 1, 65535, 7000)
  config.maxStreams = clampNumber(config.maxStreams, 1, 12, 8)
  config.maxCandidates = clampNumber(config.maxCandidates, 1, 10, 5)
  config.maxSearchQueries = clampNumber(config.maxSearchQueries, 1, 12, 5)
  config.maxSlugProbes = clampNumber(config.maxSlugProbes, 0, 12, 5)
  config.maxEpisodePages = clampNumber(config.maxEpisodePages, 1, 100, 60)
  config.tokenTtlHours = clampNumber(config.tokenTtlHours, 1, 168, 12)
  config.proxyTokenTtlHours = clampNumber(config.proxyTokenTtlHours, 1, 168, 12)
  config.proxyDnsCacheMs = clampNumber(config.proxyDnsCacheMs, 0, 3600000, 300000)
  config.requestTimeoutMs = clampNumber(config.requestTimeoutMs, 3000, 60000, 15000)

  config.limits.enabled = config.limits.enabled !== false
  config.limits.trustProxy = config.limits.trustProxy !== false
  config.limits.catalogPerMinute = clampNumber(config.limits.catalogPerMinute, 1, 6000, 60)
  config.limits.metaPerMinute = clampNumber(config.limits.metaPerMinute, 1, 6000, 30)
  config.limits.streamPerMinute = clampNumber(config.limits.streamPerMinute, 1, 6000, 40)
  config.limits.megaPerMinute = clampNumber(config.limits.megaPerMinute, 1, 6000, 120)
  config.limits.proxyPerMinute = clampNumber(config.limits.proxyPerMinute, 1, 12000, 1200)
  config.limits.apiPerMinute = clampNumber(config.limits.apiPerMinute, 1, 6000, 10)
  config.limits.pagePerMinute = clampNumber(config.limits.pagePerMinute, 1, 6000, 120)
  config.limits.globalPerMinute = clampNumber(config.limits.globalPerMinute, 10, 60000, 600)
  config.limits.maxConcurrentJobs = clampNumber(config.limits.maxConcurrentJobs, 1, 32, 6)
  config.limits.jobWaitMs = clampNumber(config.limits.jobWaitMs, 100, 10000, 1500)
  config.limits.maxConcurrentStreamsGlobal = clampNumber(config.limits.maxConcurrentStreamsGlobal, 1, 64, 8)
  config.limits.maxConcurrentStreamsPerIp = clampNumber(config.limits.maxConcurrentStreamsPerIp, 1, 16, 3)
  config.limits.maxConnections = clampNumber(config.limits.maxConnections, 10, 5000, 200)
  config.limits.dailyBandwidthGb = clampNumber(config.limits.dailyBandwidthGb, 0, 100000, 60)
  config.limits.perIpDailyBandwidthGb = clampNumber(config.limits.perIpDailyBandwidthGb, 0, 100000, 20)
  config.limits.maxSearchLength = clampNumber(config.limits.maxSearchLength, 8, 120, 64)
  config.limits.minSearchLength = clampNumber(config.limits.minSearchLength, 1, 10, 2)
  config.limits.maxSkip = clampNumber(config.limits.maxSkip, 0, 100000, 1000)

  config.baseUrl = String(config.katanime.baseUrl || DEFAULTS.katanime.baseUrl).replace(/\/+$/g, '')
  config.publicUrl = String(config.publicUrl || '').replace(/\/+$/g, '')
  config.publicMode = explicitPublicMode ? Boolean(config.publicMode) : Boolean(config.publicUrl)
  config.adminToken = String(config.adminToken || '').trim()
  config.repoUrl = /^https?:\/\//i.test(String(config.repoUrl || '').trim()) ? String(config.repoUrl).trim() : ''
  config.contactEmail = String(config.contactEmail || '').trim().slice(0, 120)
  config.secret = String(config.secret || '').trim() || persistSecret()

  return config
}

module.exports = {
  CONFIG_PATH,
  DATA_DIR,
  DEFAULTS,
  ROOT,
  loadConfig
}
