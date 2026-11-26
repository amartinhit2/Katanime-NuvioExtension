'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { buildQueries, buildSlugProbes, mergeCandidates, parseMediaId } = require('../src/resolver')

test('parseMediaId soporta los prefijos de Nuvio/Stremio', () => {
  assert.deepEqual(parseMediaId('tt0409591:1:1'), {
    base: 'tt0409591',
    prefix: 'tt',
    season: 1,
    episode: 1
  })
  assert.deepEqual(parseMediaId('kitsu:1234:2:5'), {
    base: 'kitsu:1234',
    prefix: 'kitsu',
    season: 2,
    episode: 5
  })
  assert.deepEqual(parseMediaId('mal:21:1:1'), {
    base: 'mal:21',
    prefix: 'mal',
    season: 1,
    episode: 1
  })
  assert.deepEqual(parseMediaId('anilist:16498:1:1'), {
    base: 'anilist:16498',
    prefix: 'anilist',
    season: 1,
    episode: 1
  })
  assert.deepEqual(parseMediaId('tmdb:94997:1:1'), {
    base: 'tmdb:94997',
    prefix: 'tmdb',
    season: 1,
    episode: 1
  })
  assert.equal(parseMediaId('tt0409591:1').episode, null)
  assert.equal(parseMediaId('foo:1'), null)
  assert.equal(parseMediaId(''), null)
})

test('buildQueries incluye titulos alternos y la temporada', () => {
  const meta = {
    type: 'series',
    title: 'Attack on Titan',
    aliases: ['Attack on Titan', 'Shingeki no Kyojin', '進撃の巨人'],
    season: 2,
    episode: 1
  }

  const queries = buildQueries(meta)
  assert.ok(queries.includes('Attack on Titan'))
  assert.ok(queries.some((query) => /2nd season/i.test(query)))
  assert.ok(queries.includes('Shingeki no Kyojin'))
  assert.ok(queries.some((query) => /Shingeki no Kyojin 2nd season/i.test(query)))
  assert.equal(new Set(queries.map((query) => query.toLowerCase())).size, queries.length)
})

test('buildSlugProbes prioriza variantes de Katanime', () => {
  const meta = {
    type: 'series',
    title: 'Jujutsu Kaisen',
    aliases: ['Jujutsu Kaisen 2nd Season'],
    season: 2,
    episode: 1
  }

  const slugs = buildSlugProbes(meta)
  assert.ok(slugs.includes('jujutsu-kaisen'))
  assert.ok(slugs.includes('jujutsu-kaisen-2nd-season'))
})

test('buildSlugProbes añade sufijos de pelicula', () => {
  const meta = {
    type: 'movie',
    title: 'Jujutsu Kaisen 0',
    aliases: ['Jujutsu Kaisen 0 Movie'],
    season: null,
    episode: null
  }

  const slugs = buildSlugProbes(meta)
  assert.ok(slugs.includes('jujutsu-kaisen-0-movie'))
})

test('mergeCandidates deduplica por URL y conserva la mejor fuente', () => {
  const merged = mergeCandidates(
    [
      { url: 'https://katanime.net/anime/naruto/', title: 'Naruto', source: 'search', hitRank: 1 },
      { url: 'https://katanime.net/anime/boruto/', title: 'Boruto', source: 'search', hitRank: 0 }
    ],
    [
      { url: 'https://katanime.net/anime/naruto/', title: 'Naruto', slug: 'naruto', type: 'Anime', source: 'slug' }
    ]
  )

  assert.equal(merged.length, 2)
  const naruto = merged.find((candidate) => candidate.url.includes('/naruto/'))
  assert.equal(naruto.source, 'slug')
  assert.equal(naruto.hitRank, 1)
})
