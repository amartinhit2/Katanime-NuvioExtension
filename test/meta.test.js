'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { TtlCache } = require('../src/cache')
const { MetaResolver } = require('../src/meta')

function createResolver() {
  const config = {
    language: 'es-ES',
    requestTimeoutMs: 1000,
    enrichAliases: false,
    katanime: { userAgent: 'test' }
  }
  return new MetaResolver({
    config,
    cache: new TtlCache({ max: 10 }),
    logger: { debug() {}, warn() {}, info() {}, error() {} }
  })
}

const SERIES_MEDIA = {
  id: 16498,
  idMal: 16498,
  title: {
    romaji: 'Shingeki no Kyojin',
    english: 'Attack on Titan',
    native: '進撃の巨人'
  },
  synonyms: ['SnK', 'AoT'],
  seasonYear: 2013,
  episodes: 25,
  format: 'TV',
  description: 'Titanes.'
}

test('buildAniListMeta conserva romaji, ingles, nativo y sinonimos', () => {
  const resolver = createResolver()
  const meta = resolver.buildAniListMeta(SERIES_MEDIA, 'anilist:16498')

  assert.equal(meta.title, 'Attack on Titan')
  assert.equal(meta.type, 'series')
  assert.equal(meta.year, 2013)
  assert.equal(meta.totalEpisodes, 25)
  assert.deepEqual(meta.seasons, { 1: 25 })
  assert.ok(meta.aliases.includes('Shingeki no Kyojin'))
  assert.ok(meta.aliases.includes('SnK'))
  assert.equal(meta.malId, 16498)
})

test('buildAniListMeta detecta peliculas y no inventa temporadas', () => {
  const resolver = createResolver()
  const meta = resolver.buildAniListMeta({
    id: 21519,
    idMal: 32281,
    title: { romaji: 'Kimi no Na wa.', english: 'Your Name.', native: '君の名は。' },
    synonyms: ['Your Name', 'Kimi no Na wa'],
    seasonYear: 2016,
    episodes: 1,
    format: 'MOVIE',
    description: ''
  }, 'mal:32281')

  assert.equal(meta.type, 'movie')
  assert.equal(meta.format, 'MOVIE')
  assert.deepEqual(meta.seasons, {})
  assert.equal(meta.totalEpisodes, 0)
  assert.ok(meta.aliases.includes('Kimi no Na wa.'))
  assert.ok(meta.aliases.includes('Your Name.'))
})

test('formatBonus prioriza el formato esperado', () => {
  const resolver = createResolver()
  assert.ok(resolver.formatBonus('MOVIE', 'movie') > 0)
  assert.ok(resolver.formatBonus('TV', 'series') > 0)
  assert.ok(resolver.formatBonus('MOVIE', 'series') < 0)
  assert.ok(resolver.formatBonus('TV', 'movie') < 0)
})
