'use strict'

const { sleep } = require('./util')

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504])

class HttpClient {
  constructor({
    userAgent,
    language = 'es-ES,es;q=0.9',
    timeoutMs = 15000,
    retries = 2,
    logger = console
  } = {}) {
    this.userAgent = userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    this.language = language
    this.timeoutMs = timeoutMs
    this.retries = retries
    this.logger = logger
    this.cookies = new Map()
  }

  cookieHeader() {
    return [...this.cookies.values()].join('; ')
  }

  storeCookies(response) {
    const list = typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : []

    for (const raw of list) {
      const pair = String(raw).split(';')[0]
      const separator = pair.indexOf('=')
      if (separator <= 0) continue
      const name = pair.slice(0, separator).trim()
      const value = pair.slice(separator + 1).trim()
      if (!name) continue
      if (!value || /max-age=0/i.test(String(raw))) {
        this.cookies.delete(name)
      } else {
        this.cookies.set(name, `${name}=${value}`)
      }
    }
  }

  async request(url, options = {}) {
    const {
      method = 'GET',
      headers = {},
      body,
      timeoutMs = this.timeoutMs,
      referer
    } = options
    const retries = Number.isFinite(options.retries) ? options.retries : this.retries

    let lastError = null

    for (let attempt = 0; attempt <= retries; attempt += 1) {
      const requestHeaders = {
        'User-Agent': this.userAgent,
        'Accept-Language': this.language,
        Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
        ...headers
      }

      const cookie = this.cookieHeader()
      if (cookie) requestHeaders.Cookie = cookie
      if (referer) requestHeaders.Referer = referer

      try {
        const response = await fetch(url, {
          method,
          headers: requestHeaders,
          body,
          redirect: 'follow',
          signal: AbortSignal.timeout(timeoutMs)
        })

        this.storeCookies(response)

        if (RETRYABLE_STATUS.has(response.status) && attempt < retries) {
          const retryAfter = Number(response.headers.get('retry-after'))
          const delay = Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, 5000)
            : 400 * (attempt + 1)
          this.logger.warn?.(`[http] ${response.status} en ${url}; reintentando en ${delay}ms`)
          await response.text().catch(() => '')
          await sleep(delay)
          continue
        }

        return response
      } catch (error) {
        lastError = error
        if (attempt >= retries) break
        const delay = 500 * (attempt + 1)
        this.logger.warn?.(`[http] error en ${url}: ${error.message}; reintentando en ${delay}ms`)
        await sleep(delay)
      }
    }

    throw lastError || new Error(`No se pudo conectar con ${url}`)
  }

  async text(url, options = {}) {
    const response = await this.request(url, options)
    const text = await response.text()
    return { response, text }
  }

  async json(url, options = {}) {
    const response = await this.request(url, {
      ...options,
      headers: {
        Accept: 'application/json',
        ...(options.headers || {})
      }
    })
    const text = await response.text()
    try {
      return { response, json: text ? JSON.parse(text) : null, text }
    } catch (error) {
      const preview = text.slice(0, 180).replace(/\s+/g, ' ')
      throw new Error(`Respuesta JSON invalida (${response.status}) de ${url}: ${preview}`)
    }
  }

  async postForm(url, fields, options = {}) {
    return this.request(url, {
      ...options,
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Requested-With': 'XMLHttpRequest',
        ...(options.headers || {})
      },
      body: new URLSearchParams(fields).toString()
    })
  }
}

module.exports = { HttpClient }
