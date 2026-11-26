'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { loadConfig, DEFAULTS } = require('../src/config')

const SECRET = 'a'.repeat(64)

test('loadConfig activa el modo publico cuando hay PUBLIC_URL', () => {
  const config = loadConfig({ secret: SECRET, publicUrl: 'https://mini.tail1234.ts.net/' })
  assert.equal(config.publicUrl, 'https://mini.tail1234.ts.net')
  assert.equal(config.publicMode, true)
})

test('loadConfig respeta publicMode explicito', () => {
  const config = loadConfig({
    secret: SECRET,
    publicUrl: 'https://mini.tail1234.ts.net',
    publicMode: false
  })
  assert.equal(config.publicMode, false)
})

test('loadConfig limita valores fuera de rango', () => {
  const config = loadConfig({
    secret: SECRET,
    limits: {
      catalogPerMinute: 999999,
      maxConcurrentStreamsPerIp: 0,
      dailyBandwidthGb: -10,
      maxSearchLength: 1000
    }
  })

  assert.equal(config.limits.catalogPerMinute, 6000)
  assert.equal(config.limits.maxConcurrentStreamsPerIp, 1)
  assert.equal(config.limits.dailyBandwidthGb, 0)
  assert.equal(config.limits.maxSearchLength, 120)
})

test('loadConfig conserva los limites por defecto', () => {
  const config = loadConfig({ secret: SECRET })
  assert.equal(config.limits.enabled, true)
  assert.equal(config.limits.trustProxy, true)
  assert.equal(config.limits.catalogPerMinute, DEFAULTS.limits.catalogPerMinute)
  assert.equal(config.limits.maxConcurrentStreamsGlobal, DEFAULTS.limits.maxConcurrentStreamsGlobal)
})

test('loadConfig normaliza adminToken, repoUrl y contacto', () => {
  const config = loadConfig({
    secret: SECRET,
    adminToken: '  abc123  ',
    repoUrl: 'ftp://no-valido',
    contactEmail: '  hola@example.com '
  })

  assert.equal(config.adminToken, 'abc123')
  assert.equal(config.repoUrl, '')
  assert.equal(config.contactEmail, 'hola@example.com')
})
