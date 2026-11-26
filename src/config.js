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
  secret: '',
  language: 'es-ES,es;q=0.9',
  maxStreams: 3,
  maxCandidates: 5,
  maxSearchQueries: 5,
  maxSlugProbes: 5,
  maxEpisodePages: 60,
  tokenTtlHours: 12,
  enrichAliases: true,
  includeWebFallback: true,
  verifyMegaFiles: true,
  requestTimeoutMs: 15000,
  tmdbApiKey: '',
  katanime: {
    baseUrl: 'https://katanime.net',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
  },
  mega: {
    maxConnections: 1,
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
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
  if (env.PORT) config.port = env.PORT
  if (env.HOST) config.host = env.HOST
  if (env.PUBLIC_URL) config.publicUrl = env.PUBLIC_URL
  if (env.SECRET) config.secret = env.SECRET
  if (env.TMDB_API_KEY) config.tmdbApiKey = env.TMDB_API_KEY
  if (env.LOG_LEVEL) config.logLevel = env.LOG_LEVEL

  config.port = clampNumber(config.port, 1, 65535, 7000)
  config.maxStreams = clampNumber(config.maxStreams, 1, 10, 3)
  config.maxCandidates = clampNumber(config.maxCandidates, 1, 10, 5)
  config.maxSearchQueries = clampNumber(config.maxSearchQueries, 1, 12, 5)
  config.maxSlugProbes = clampNumber(config.maxSlugProbes, 0, 12, 5)
  config.maxEpisodePages = clampNumber(config.maxEpisodePages, 1, 100, 60)
  config.tokenTtlHours = clampNumber(config.tokenTtlHours, 1, 168, 12)
  config.requestTimeoutMs = clampNumber(config.requestTimeoutMs, 3000, 60000, 15000)
  config.baseUrl = String(config.katanime.baseUrl || DEFAULTS.katanime.baseUrl).replace(/\/+$/g, '')
  config.publicUrl = String(config.publicUrl || '').replace(/\/+$/g, '')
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
