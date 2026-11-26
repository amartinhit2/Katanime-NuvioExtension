'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {
  applyEpisodeCountScore,
  cumulativeEpisodesBefore,
  episodeNumbers,
  looksLikeEarlierSeason,
  rankCandidates
} = require('../src/matcher')
const { attachPartOffsets } = require('../src/resolver')

function narutoMeta(season, episode) {
  return {
    type: 'series',
    title: 'Naruto',
    aliases: ['Naruto', 'ナルト'],
    year: 2002,
    season,
    episode,
    seasons: { 1: 35, 2: 48, 3: 48, 4: 48, 5: 41 },
    totalEpisodes: 220,
    maxSeason: 5,
    seasonCount: 5
  }
}

function candidate(overrides) {
  return {
    title: 'Naruto',
    slug: 'naruto',
    url: 'https://katanime.net/anime/naruto/',
    type: 'Anime',
    year: 2002,
    source: 'slug',
    ...overrides
  }
}

test('cumulativeEpisodesBefore suma solo temporadas anteriores', () => {
  assert.equal(cumulativeEpisodesBefore(narutoMeta(2, 1), 2), 35)
  assert.equal(cumulativeEpisodesBefore(narutoMeta(3, 1), 3), 83)
  assert.equal(cumulativeEpisodesBefore(narutoMeta(1, 1), 1), 0)
})

test('rankCandidates prioriza el slug exacto sobre resultados de busqueda', () => {
  const meta = narutoMeta(1, 1)
  const ranked = rankCandidates([
    candidate({ title: 'Boruto: Naruto Next Generations', slug: 'boruto', source: 'search', hitRank: 0, year: 2017 }),
    candidate({ title: 'Naruto', slug: 'naruto', source: 'slug' })
  ], meta)

  assert.equal(ranked[0].slug, 'naruto')
})

test('Naruto S2E1 se mapea a numero absoluto 36', () => {
  const meta = narutoMeta(2, 1)
  const numbers = episodeNumbers(candidate({ total: 220 }), meta)
  assert.deepEqual(numbers, [36])
})

test('Naruto S1E1 usa el episodio 1', () => {
  const meta = narutoMeta(1, 1)
  assert.deepEqual(episodeNumbers(candidate({ total: 220 }), meta), [1])
})

test('una entrada de temporada anterior no se usa para otra temporada', () => {
  const meta = {
    type: 'series',
    title: 'Jujutsu Kaisen',
    aliases: ['Jujutsu Kaisen'],
    year: 2020,
    season: 3,
    episode: 1,
    seasons: { 1: 24, 2: 23, 3: 12 },
    totalEpisodes: 59,
    maxSeason: 3,
    seasonCount: 3
  }

  const firstSeason = candidate({
    title: 'Jujutsu Kaisen',
    slug: 'jujutsu-kaisen-tv',
    total: 24,
    source: 'search'
  })
  assert.equal(looksLikeEarlierSeason(firstSeason, meta), true)
  assert.deepEqual(episodeNumbers(firstSeason, meta), [])

  const thirdSeason = candidate({
    title: 'Jujutsu Kaisen: Shimetsu Kaiyuu - Zenpen',
    slug: 'jujutsu-kaisen-shimetsu-kaiyuu-zenpen',
    total: 12,
    source: 'search'
  })
  assert.equal(looksLikeEarlierSeason(thirdSeason, meta), false)
  assert.deepEqual(episodeNumbers(thirdSeason, meta), [1])
})

test('una temporada sin entrada propia no cae en el episodio 1 de la primera temporada', () => {
  const meta = {
    type: 'series',
    title: 'Attack on Titan',
    aliases: ['Attack on Titan', 'Shingeki no Kyojin'],
    year: 2013,
    season: 2,
    episode: 1,
    seasons: { 1: 25, 2: 12, 3: 22, 4: 30 },
    totalEpisodes: 89,
    maxSeason: 4,
    seasonCount: 4
  }

  const baseEntry = candidate({
    title: 'Shingeki no Kyojin',
    slug: 'shingeki-no-kyojin',
    year: 2013,
    total: 25,
    source: 'slug'
  })

  assert.equal(looksLikeEarlierSeason(baseEntry, meta), true)
  assert.deepEqual(episodeNumbers(baseEntry, meta), [])

  const seasonTwo = candidate({
    title: 'Shingeki no Kyojin Season 2',
    slug: 'shingeki-no-kyojin-season-2',
    year: 2017,
    total: 12,
    source: 'search'
  })
  assert.deepEqual(episodeNumbers(seasonTwo, meta), [1])
})

test('las partes usan el total de la parte anterior como desplazamiento', () => {
  const meta = {
    type: 'series',
    title: 'Attack on Titan',
    aliases: ['Attack on Titan', 'Shingeki no Kyojin'],
    year: 2013,
    season: 4,
    episode: 17,
    seasons: { 1: 25, 2: 12, 3: 22, 4: 30 },
    totalEpisodes: 89,
    maxSeason: 4,
    seasonCount: 4
  }

  const partOne = candidate({
    title: 'Shingeki no Kyojin: The Final Season',
    slug: 'shingeki-no-kyojin-the-final-season',
    total: 16,
    source: 'search'
  })
  const partTwo = candidate({
    title: 'Shingeki no Kyojin: The Final Season Part 2',
    slug: 'shingeki-no-kyojin-the-final-season-part-2',
    total: 12,
    source: 'search'
  })

  attachPartOffsets([partOne, partTwo])
  assert.equal(partTwo.partOffset, 16)
  assert.deepEqual(episodeNumbers(partTwo, meta), [1])
})

test('las peliculas usan el episodio 1', () => {
  const meta = {
    type: 'movie',
    title: 'Jujutsu Kaisen 0',
    aliases: ['Jujutsu Kaisen 0'],
    year: 2021,
    season: null,
    episode: null,
    seasons: {},
    totalEpisodes: 0,
    maxSeason: null,
    seasonCount: 0
  }

  assert.deepEqual(episodeNumbers(candidate({ title: 'Jujutsu Kaisen 0 Movie', type: 'Pelicula', total: 1 }), meta), [1])
})

test('rankCandidates usa los titulos alternos de la ficha de Katanime', () => {
  const meta = {
    type: 'series',
    title: 'Attack on Titan',
    aliases: ['Attack on Titan'],
    year: 2013,
    season: 2,
    episode: 1,
    seasons: { 1: 25, 2: 12, 3: 22, 4: 30 },
    totalEpisodes: 89,
    maxSeason: 4,
    seasonCount: 4
  }

  const ranked = rankCandidates([
    candidate({
      title: 'Shingeki no Kyojin Season 2',
      altTitles: ['Attack on Titan Season 2'],
      slug: 'shingeki-no-kyojin-season-2',
      source: 'search'
    })
  ], meta)

  assert.equal(ranked.length, 1)
  assert.equal(ranked[0].slug, 'shingeki-no-kyojin-season-2')
  assert.equal(ranked[0].candidateSeason, 2)
})

test('applyEpisodeCountScore premia la entrada con el numero de episodios correcto', () => {
  const meta = {
    type: 'series',
    title: 'Jujutsu Kaisen',
    aliases: ['Jujutsu Kaisen'],
    year: 2020,
    season: 3,
    episode: 1,
    seasons: { 1: 24, 2: 23, 3: 12 },
    totalEpisodes: 59,
    maxSeason: 3,
    seasonCount: 3
  }

  const first = { total: 24, score: 1 }
  const third = { total: 12, score: 0.8 }
  assert.ok(applyEpisodeCountScore(third, meta) > applyEpisodeCountScore(first, meta))
})
