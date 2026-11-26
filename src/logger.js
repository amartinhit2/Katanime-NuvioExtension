'use strict'

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 }

function createLogger(level = process.env.LOG_LEVEL || 'info') {
  const threshold = LEVELS[String(level).toLowerCase()] ?? LEVELS.info

  const write = (name, method, args) => {
    if ((LEVELS[name] ?? LEVELS.info) < threshold) return
    const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19)
    console[method](`[${stamp}] ${name.toUpperCase().padEnd(5)}`, ...args)
  }

  return {
    level,
    debug: (...args) => write('debug', 'debug', args),
    info: (...args) => write('info', 'log', args),
    warn: (...args) => write('warn', 'warn', args),
    error: (...args) => write('error', 'error', args)
  }
}

module.exports = { createLogger }
