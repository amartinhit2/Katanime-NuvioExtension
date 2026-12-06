'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {
  baseUrlFromRequest,
  decodeEntities,
  extractSeasonInfo,
  isAbortError,
  normalizeTitle,
  ordinal,
  parseRange,
  signToken,
  slugVariants,
  slugify,
  titleSimilarity,
  verifyToken,
  withTimeout
} = require('../src/util')

test('slugify genera slugs compatibles con Katanime', () => {
  assert.equal(slugify('Shingeki no Kyojin: The Final Season'), 'shingeki-no-kyojin-the-final-season')
  assert.equal(slugify('Jujutsu Kaisen 0 Movie'), 'jujutsu-kaisen-0-movie')
  assert.equal(slugify('Kimi no Na wa.'), 'kimi-no-na-wa')
  assert.equal(slugify('Boku no Hero Academia & Friends'), 'boku-no-hero-academia-and-friends')
})

test('normalizeTitle elimina acentos, puntuacion y stopwords', () => {
  assert.equal(normalizeTitle('Jujutsu Kaisen: Shimetsu Kaiyuu - Zenpen'), 'jujutsu kaisen shimetsu kaiyuu zenpen')
  assert.equal(normalizeTitle('Shingeki no Kyojin'), 'shingeki kyojin')
  assert.equal(normalizeTitle('The Promised Neverland'), 'promised neverland')
})

test('extractSeasonInfo detecta temporadas y partes', () => {
  const second = extractSeasonInfo('Jujutsu Kaisen 2nd Season')
  assert.equal(second.season, 2)
  assert.equal(second.base, 'Jujutsu Kaisen')

  const final = extractSeasonInfo('Shingeki no Kyojin: The Final Season Part 2')
  assert.equal(final.final, true)
  assert.equal(final.part, 2)
  assert.equal(final.base, 'Shingeki no Kyojin')

  const plain = extractSeasonInfo('One Piece')
  assert.equal(plain.season, null)
  assert.equal(plain.base, 'One Piece')

  const roman = extractSeasonInfo('Mob Psycho 100 Season II')
  assert.equal(roman.season, 2)
})

test('slugVariants prioriza la variante de temporada', () => {
  const variants = slugVariants('Jujutsu Kaisen', 2)
  assert.ok(variants.includes('jujutsu-kaisen-2nd-season'))
  assert.ok(variants.includes('jujutsu-kaisen-season-2'))
  assert.ok(variants.includes('jujutsu-kaisen'))
})

test('titleSimilarity distingue titulos relacionados pero no identicos', () => {
  assert.equal(titleSimilarity('Naruto', 'Naruto'), 1)
  assert.ok(titleSimilarity('Jujutsu Kaisen', 'Jujutsu Kaisen: Shimetsu Kaiyuu - Zenpen') > 0.7)
  assert.ok(titleSimilarity('Naruto', 'Boruto: Naruto Next Generations') < titleSimilarity('Naruto', 'Naruto Shippuden'))
})

test('parseRange soporta rangos abiertos, cerrados y sufijos', () => {
  assert.deepEqual(parseRange('bytes=0-63', 1000), { start: 0, end: 63 })
  assert.deepEqual(parseRange('bytes=500-', 1000), { start: 500, end: 999 })
  assert.deepEqual(parseRange('bytes=-100', 1000), { start: 900, end: 999 })
  assert.deepEqual(parseRange('bytes=990-2000', 1000), { start: 990, end: 999 })
  assert.deepEqual(parseRange('bytes=1000-', 1000), { unsatisfiable: true })
  assert.equal(parseRange('bytes=0-1,3-4', 1000), null)
  assert.equal(parseRange(null, 1000), null)
})

test('tokens firmados se verifican y detectan manipulacion o caducidad', () => {
  const secret = 'test-secret'
  const token = signToken({ u: 'https://mega.nz/file/abc#key', e: Date.now() + 60000 }, secret)
  const payload = verifyToken(token, secret)
  assert.equal(payload.u, 'https://mega.nz/file/abc#key')
  assert.equal(verifyToken(`${token}x`, secret), null)
  assert.equal(verifyToken(token, 'otro-secreto'), null)

  const expired = signToken({ u: 'x', e: Date.now() - 1 }, secret)
  assert.equal(verifyToken(expired, secret), null)
})

test('baseUrlFromRequest respeta headers de proxy y valida el host', () => {
  const config = { port: 7000, publicUrl: '' }
  const request = {
    headers: { 'x-forwarded-proto': 'https', 'x-forwarded-host': 'addon.example.com' },
    socket: {}
  }
  assert.equal(baseUrlFromRequest(request, config), 'https://addon.example.com')

  const malicious = {
    headers: { host: 'evil.com/<script>' },
    socket: {}
  }
  assert.equal(baseUrlFromRequest(malicious, config), 'http://127.0.0.1:7000')

  assert.equal(baseUrlFromRequest({ headers: {}, socket: {} }, { port: 7000, publicUrl: 'https://fixed.example/' }), 'https://fixed.example')
})

test('isAbortError detecta desconexiones del reproductor', () => {
  const abort = new Error('This operation was aborted')
  abort.name = 'AbortError'
  assert.equal(isAbortError(abort), true)
  assert.equal(isAbortError({ code: 'ABORT_ERR' }), true)
  assert.equal(isAbortError(Object.assign(new Error('premature close'), { code: 'ERR_STREAM_PREMATURE_CLOSE' })), true)
  assert.equal(isAbortError(new Error('MEGA returned a 509 status code')), false)
  assert.equal(isAbortError(null), false)
})

test('utilidades varias', () => {
  assert.equal(ordinal(1), '1st')
  assert.equal(ordinal(2), '2nd')
  assert.equal(ordinal(3), '3rd')
  assert.equal(ordinal(4), '4th')
  assert.equal(ordinal(11), '11th')
  assert.equal(decodeEntities('Kimi no Na wa &quot;Your Name&quot; &#039;'), "Kimi no Na wa \"Your Name\" '")
})

test('withTimeout resuelve a tiempo y rechaza cuando se agota', async () => {
  assert.equal(await withTimeout(Promise.resolve('ok'), 1000), 'ok')

  await assert.rejects(
    withTimeout(new Promise(() => {}), 20, 'demasiado lento'),
    /demasiado lento/
  )

  assert.equal(await withTimeout(Promise.resolve('sin-limite'), 0), 'sin-limite')
})
