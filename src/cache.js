'use strict'

class TtlCache {
  constructor({ max = 2000, defaultTtl = 5 * 60 * 1000, logger = console } = {}) {
    this.max = max
    this.defaultTtl = defaultTtl
    this.logger = logger
    this.entries = new Map()
    this.inFlight = new Map()
  }

  get(key) {
    const entry = this.entries.get(key)
    if (!entry) return undefined
    if (entry.expiresAt <= Date.now()) {
      this.entries.delete(key)
      return undefined
    }
    // Refresh LRU position.
    this.entries.delete(key)
    this.entries.set(key, entry)
    return entry.value
  }

  set(key, value, ttl = this.defaultTtl) {
    if (this.entries.has(key)) this.entries.delete(key)
    this.entries.set(key, { value, expiresAt: Date.now() + ttl })
    while (this.entries.size > this.max) {
      const oldest = this.entries.keys().next().value
      this.entries.delete(oldest)
    }
    return value
  }

  delete(key) {
    this.entries.delete(key)
    this.inFlight.delete(key)
  }

  deletePrefix(prefix) {
    for (const key of this.entries.keys()) {
      if (key.startsWith(prefix)) this.entries.delete(key)
    }
    for (const key of this.inFlight.keys()) {
      if (key.startsWith(prefix)) this.inFlight.delete(key)
    }
  }

  clear() {
    this.entries.clear()
    this.inFlight.clear()
  }

  async wrap(key, ttl, resolver) {
    const cached = this.get(key)
    if (cached !== undefined) return cached

    const pending = this.inFlight.get(key)
    if (pending) return pending

    const promise = (async () => {
      try {
        const value = await resolver()
        if (value !== undefined) this.set(key, value, ttl ?? this.defaultTtl)
        return value
      } finally {
        this.inFlight.delete(key)
      }
    })()

    this.inFlight.set(key, promise)
    return promise
  }
}

module.exports = { TtlCache }
