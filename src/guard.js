'use strict'

const fs = require('fs')
const path = require('path')
const { DATA_DIR } = require('./config')

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY_IP_LIMIT = 500

const DEFAULT_LIMITS = {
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
  maxSkip: 1000,
  maxKeys: 20000
}

const RULES = {
  catalog: (limits) => [limits.catalogPerMinute, MINUTE],
  meta: (limits) => [limits.metaPerMinute, MINUTE],
  stream: (limits) => [limits.streamPerMinute, MINUTE],
  mega: (limits) => [limits.megaPerMinute, MINUTE],
  proxy: (limits) => [limits.proxyPerMinute, MINUTE],
  api: (limits) => [limits.apiPerMinute, MINUTE],
  page: (limits) => [limits.pagePerMinute, MINUTE]
}

function normalizeIp(value) {
  let text = String(value ?? '').trim()
  if (!text) return ''

  if (text.startsWith('[')) {
    const end = text.indexOf(']')
    if (end !== -1) text = text.slice(1, end)
  } else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(text)) {
    text = text.replace(/:\d+$/, '')
  }

  text = text.replace(/%.+$/, '').toLowerCase()
  if (text.startsWith('::ffff:') && /^\d{1,3}(?:\.\d{1,3}){3}$/.test(text.slice(7))) {
    return text.slice(7)
  }
  if (text === '::1') return '127.0.0.1'
  return text
}

// Con Tailscale Funnel (o cualquier proxy delante) la IP real llega en
// X-Forwarded-For. El proxy anade la suya al final, asi que la ultima entrada
// es la que no puede falsificar el cliente.
function clientIp(req, { trustProxy = true } = {}) {
  const headers = (req && req.headers) || {}

  if (trustProxy) {
    const forwarded = headers['x-forwarded-for']
    if (forwarded) {
      const parts = String(forwarded).split(',').map((part) => normalizeIp(part)).filter(Boolean)
      for (let index = parts.length - 1; index >= 0; index -= 1) {
        const candidate = parts[index]
        if (candidate && candidate !== 'unknown') return candidate
      }
    }
    const direct = normalizeIp(headers['cf-connecting-ip'] || headers['x-real-ip'])
    if (direct) return direct
  }

  const socketIp = normalizeIp(req && req.socket && req.socket.remoteAddress)
  return socketIp || 'unknown'
}

function localDayKey(date = new Date()) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function toBytesFromGb(value) {
  const gb = Number(value)
  if (!Number.isFinite(gb) || gb <= 0) return 0
  return Math.round(gb * 1024 * 1024 * 1024)
}

class RateLimiter {
  constructor({ maxKeys = 20000 } = {}) {
    this.maxKeys = Math.max(1000, Number(maxKeys) || 20000)
    this.buckets = new Map()
    this.operations = 0
  }

  consume(key, limit, windowMs) {
    const capacity = Math.max(1, Number(limit) || 1)
    const window = Math.max(1000, Number(windowMs) || MINUTE)
    const now = Date.now()

    let bucket = this.buckets.get(key)
    if (bucket) {
      this.buckets.delete(key)
    } else {
      bucket = { tokens: capacity, updated: now }
    }

    const elapsed = Math.max(0, now - bucket.updated)
    if (elapsed > 0) {
      bucket.tokens = Math.min(capacity, bucket.tokens + (elapsed / window) * capacity)
      bucket.updated = now
    }

    let result
    if (bucket.tokens < 1) {
      const missing = 1 - bucket.tokens
      result = {
        allowed: false,
        limit: capacity,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((missing / capacity) * (window / 1000)))
      }
    } else {
      bucket.tokens -= 1
      result = {
        allowed: true,
        limit: capacity,
        remaining: Math.max(0, Math.floor(bucket.tokens)),
        retryAfterSeconds: 0
      }
    }

    this.buckets.set(key, bucket)
    this.operations += 1
    if (this.buckets.size > this.maxKeys) this.trim()
    else if (this.operations % 2048 === 0) this.prune()
    return result
  }

  trim() {
    while (this.buckets.size > this.maxKeys) {
      const oldest = this.buckets.keys().next().value
      if (oldest === undefined) break
      this.buckets.delete(oldest)
    }
  }

  prune() {
    if (this.buckets.size <= this.maxKeys) return
    const now = Date.now()
    for (const [key, bucket] of this.buckets) {
      if (now - bucket.updated > HOUR) this.buckets.delete(key)
      if (this.buckets.size <= this.maxKeys * 0.8) break
    }
    this.trim()
  }
}

class Semaphore {
  constructor(limit) {
    this.limit = Math.max(1, Math.round(Number(limit) || 1))
    this.active = 0
    this.waiters = []
  }

  tryAcquire() {
    if (this.active < this.limit) {
      this.active += 1
      return true
    }
    return false
  }

  acquire(timeoutMs = 0) {
    if (this.tryAcquire()) return Promise.resolve(true)
    if (!timeoutMs) return Promise.resolve(false)

    return new Promise((resolve) => {
      const waiter = { resolve, timer: null }
      waiter.timer = setTimeout(() => {
        const index = this.waiters.indexOf(waiter)
        if (index !== -1) this.waiters.splice(index, 1)
        resolve(false)
      }, Math.max(1, timeoutMs))
      this.waiters.push(waiter)
    })
  }

  release() {
    const waiter = this.waiters.shift()
    if (waiter) {
      // El turno pasa directo al siguiente sin liberar el contador.
      clearTimeout(waiter.timer)
      waiter.resolve(true)
      return
    }
    this.active = Math.max(0, this.active - 1)
  }
}

class UsageBudget {
  constructor({ file = null, dailyBytes = 0, perIpBytes = 0, logger = console, saveIntervalMs = 20000 } = {}) {
    this.file = file
    this.dailyBytes = Math.max(0, Number(dailyBytes) || 0)
    this.perIpBytes = Math.max(0, Number(perIpBytes) || 0)
    this.logger = logger
    this.saveIntervalMs = saveIntervalMs
    this.day = localDayKey()
    this.total = 0
    this.byIp = new Map()
    this.dirty = false
    this.timer = null
    this.load()
  }

  load() {
    if (!this.file) return
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      if (raw && raw.day === this.day) {
        this.total = Math.max(0, Number(raw.total) || 0)
        if (raw.ips && typeof raw.ips === 'object') {
          for (const [ip, bytes] of Object.entries(raw.ips)) {
            const value = Number(bytes)
            if (Number.isFinite(value) && value > 0) this.byIp.set(ip, value)
          }
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        this.logger.warn(`[guard] no se pudo leer el consumo guardado: ${error.message}`)
      }
    }
  }

  rollover() {
    const today = localDayKey()
    if (today === this.day) return
    this.day = today
    this.total = 0
    this.byIp.clear()
    this.dirty = true
  }

  canStream(ip) {
    this.rollover()
    if (this.dailyBytes > 0 && this.total >= this.dailyBytes) {
      return { ok: false, scope: 'global' }
    }
    if (this.perIpBytes > 0) {
      const used = this.byIp.get(ip) || 0
      if (used >= this.perIpBytes) return { ok: false, scope: 'ip' }
    }
    return { ok: true }
  }

  add(ip, bytes) {
    const amount = Number(bytes)
    if (!Number.isFinite(amount) || amount <= 0) return
    this.rollover()
    this.total += amount
    const key = ip || 'unknown'
    this.byIp.set(key, (this.byIp.get(key) || 0) + amount)
    if (this.byIp.size > DAY_IP_LIMIT) {
      const first = this.byIp.keys().next().value
      if (first !== undefined && first !== key) this.byIp.delete(first)
    }
    this.dirty = true
    this.scheduleSave()
  }

  scheduleSave() {
    if (!this.file || this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.save()
    }, this.saveIntervalMs)
    if (typeof this.timer.unref === 'function') this.timer.unref()
  }

  save() {
    if (!this.file || !this.dirty) return
    this.dirty = false
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      const payload = { day: this.day, total: this.total, ips: Object.fromEntries(this.byIp) }
      const tmp = `${this.file}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(payload), { mode: 0o600 })
      fs.renameSync(tmp, this.file)
    } catch (error) {
      this.logger.warn(`[guard] no se pudo guardar el consumo: ${error.message}`)
    }
  }

  flush() {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.save()
  }

  stats() {
    this.rollover()
    return {
      day: this.day,
      totalBytes: this.total,
      globalLimitBytes: this.dailyBytes,
      perIpLimitBytes: this.perIpBytes
    }
  }
}

class Guard {
  constructor({ config, logger = console, usageFile }) {
    const limits = { ...DEFAULT_LIMITS, ...(config && config.limits ? config.limits : {}) }
    this.config = config || {}
    this.logger = logger
    this.limits = limits
    this.enabled = limits.enabled !== false
    this.limiter = new RateLimiter({ maxKeys: limits.maxKeys })
    this.jobs = new Semaphore(limits.maxConcurrentJobs)
    this.streams = new Semaphore(limits.maxConcurrentStreamsGlobal)
    this.streamsByIp = new Map()
    this.blocked = { rate: 0, jobs: 0, streams: 0, bandwidth: 0 }
    this.startedAt = Date.now()
    this.budget = new UsageBudget({
      file: usageFile === undefined ? path.join(DATA_DIR, 'usage.json') : usageFile,
      dailyBytes: toBytesFromGb(limits.dailyBandwidthGb),
      perIpBytes: toBytesFromGb(limits.perIpDailyBandwidthGb),
      logger
    })
  }

  rule(name) {
    const factory = RULES[name]
    if (!factory) return null
    const [limit, windowMs] = factory(this.limits)
    return { name, limit: Math.max(1, Number(limit) || 1), windowMs }
  }

  check(name, ip) {
    if (!this.enabled) return { allowed: true, limit: 0, remaining: 0, retryAfterSeconds: 0 }

    const global = this.limiter.consume('global', this.limits.globalPerMinute, MINUTE)
    if (!global.allowed) {
      this.blocked.rate += 1
      return { ...global, rule: 'global' }
    }

    const rule = this.rule(name)
    if (!rule) return { ...global, rule: name }

    const result = this.limiter.consume(`${name}:${ip}`, rule.limit, rule.windowMs)
    if (!result.allowed) {
      this.blocked.rate += 1
      return { ...result, rule: name }
    }
    return { ...result, rule: name, globalRemaining: global.remaining }
  }

  async beginJob() {
    if (!this.enabled) return true
    const acquired = await this.jobs.acquire(this.limits.jobWaitMs)
    if (!acquired) this.blocked.jobs += 1
    return acquired
  }

  endJob(started) {
    if (!this.enabled || !started) return
    this.jobs.release()
  }

  beginStream(ip) {
    if (!this.enabled) return { ok: true, release() {} }

    const budget = this.budget.canStream(ip)
    if (!budget.ok) {
      this.blocked.bandwidth += 1
      return { ok: false, reason: 'bandwidth', scope: budget.scope }
    }

    const perIpLimit = this.limits.maxConcurrentStreamsPerIp
    const current = this.streamsByIp.get(ip) || 0
    if (perIpLimit > 0 && current >= perIpLimit) {
      this.blocked.streams += 1
      return { ok: false, reason: 'concurrency', scope: 'ip' }
    }

    if (!this.streams.tryAcquire()) {
      this.blocked.streams += 1
      return { ok: false, reason: 'concurrency', scope: 'global' }
    }

    this.streamsByIp.set(ip, current + 1)
    let released = false
    return {
      ok: true,
      release: () => {
        if (released) return
        released = true
        const left = (this.streamsByIp.get(ip) || 1) - 1
        if (left <= 0) this.streamsByIp.delete(ip)
        else this.streamsByIp.set(ip, left)
        this.streams.release()
      }
    }
  }

  addBytes(ip, bytes) {
    if (!this.enabled) return
    this.budget.add(ip, bytes)
  }

  canProxy(ip) {
    if (!this.enabled) return { ok: true }
    const budget = this.budget.canStream(ip)
    if (!budget.ok) {
      this.blocked.bandwidth += 1
      return { ok: false, reason: 'bandwidth', scope: budget.scope }
    }
    return { ok: true }
  }

  stats() {
    return {
      enabled: this.enabled,
      publicMode: Boolean(this.config.publicMode),
      activeStreams: this.streams.active,
      maxConcurrentStreams: this.limits.maxConcurrentStreamsGlobal,
      maxConcurrentStreamsPerIp: this.limits.maxConcurrentStreamsPerIp,
      activeJobs: this.jobs.active,
      uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
      blocked: { ...this.blocked },
      traffic: this.budget.stats()
    }
  }

  flush() {
    this.budget.flush()
  }
}

module.exports = {
  DEFAULT_LIMITS,
  Guard,
  RateLimiter,
  Semaphore,
  UsageBudget,
  clientIp,
  localDayKey,
  normalizeIp,
  toBytesFromGb
}
