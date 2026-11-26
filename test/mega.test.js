'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { TtlCache } = require('../src/cache')
const { MegaService, contentDisposition, mimeTypeFor } = require('../src/mega')

const silent = { debug() {}, info() {}, warn() {}, error() {} }

function service(secret = 'test-secret') {
  return new MegaService({
    config: { secret, tokenTtlHours: 1, mega: { maxConnections: 1 } },
    cache: new TtlCache(),
    logger: silent
  })
}

test('mimeTypeFor reconoce formatos de video habituales', () => {
  assert.equal(mimeTypeFor('capitulo.mp4'), 'video/mp4')
  assert.equal(mimeTypeFor('capitulo.mkv'), 'video/x-matroska')
  assert.equal(mimeTypeFor('capitulo.webm'), 'video/webm')
  assert.equal(mimeTypeFor('archivo.bin'), 'application/octet-stream')
  assert.equal(mimeTypeFor(''), 'application/octet-stream')
})

test('contentDisposition mantiene el nombre del archivo', () => {
  const header = contentDisposition('Naruto 01.mp4')
  assert.match(header, /^inline;/)
  assert.match(header, /Naruto 01\.mp4/)
})

test('createToken normaliza el enlace y verifyToken lo valida', () => {
  const mega = service()
  const token = mega.createToken('https://mega.nz/embed/NY9lgSaK#KEY123', 'video.mp4')
  const payload = mega.verifyToken(token)

  assert.equal(payload.u, 'https://mega.nz/file/NY9lgSaK#KEY123')
  assert.equal(payload.n, 'video.mp4')
  assert.ok(payload.e > Date.now())

  assert.equal(mega.verifyToken(`${token}x`), null)
  assert.equal(service('otro').verifyToken(token), null)
})
