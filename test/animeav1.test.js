'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')

const {
  absoluteUrl,
  parseEpisode,
  pickAnimeResult,
  isPlayerHost
} = require('../src/animeav1')

test('absoluteUrl resuelve URLs relativas y absoluta', () => {
  assert.equal(absoluteUrl('/media/tokyo-revengers/'), 'https://animeav1.com/media/tokyo-revengers/')
  assert.equal(absoluteUrl('https://animeav1.com/media/test/'), 'https://animeav1.com/media/test/')
  assert.equal(absoluteUrl('//cdn.example.com/video.mp4'), 'https://cdn.example.com/video.mp4')
  assert.equal(absoluteUrl('javascript:alert(1)'), null)
  assert.equal(absoluteUrl('data:image/png;base64,xx'), null)
  assert.equal(absoluteUrl(''), null)
})

test('parseEpisode extrae embeds y downloads', () => {
  // Build test data matching the real API structure exactly
  // Indices must match the refs in the header
  const data = [
    { media: 1, episode: 76, embeds: 5, downloads: 17 },  // data[0] - header (downloads at 17)
    null,  // data[1]
    999,   // data[2]
    undefined, // data[3] - padding
    undefined, // data[4] - padding
    { SUB: 6, DUB: 13 },  // data[5] - embeds object
    [ 7, 10 ],  // data[6] - SUB list
    { server: 8, url: 9 },  // data[7] - pair 1
    'HLS',  // data[8]
    'https://player.zilla-networks.com/play/abc',  // data[9]
    { server: 11, url: 12 },  // data[10] - pair 2
    'Voe',  // data[11]
    'https://voe.sx/e/abc',  // data[12]
    [ 14 ],  // data[13] - DUB list
    { server: 15, url: 16 },  // data[14] - pair 3
    'Byse',  // data[15]
    'https://byselapuix.com/e/abc',  // data[16]
    { SUB: 18 },  // data[17] - downloads object
    [ 19 ],  // data[18] - SUB downloads list
    { server: 20, url: 21 },  // data[19] - pair 4
    'Mega',  // data[20]
    'https://mega.nz/file/abc',  // data[21]
  ]

  const json = {
    nodes: [
      null,
      { type: 'data', data: [{ user: 1 }, null], uses: { dependencies: [] } },
      { type: 'data', data }
    ]
  }

  const result = parseEpisode(json)
  assert.equal(result.embeds.length, 3)
  assert.equal(result.embeds[0].server, 'HLS')
  assert.equal(result.embeds[0].url, 'https://player.zilla-networks.com/play/abc')
  assert.equal(result.embeds[1].server, 'Voe')
  assert.equal(result.embeds[1].url, 'https://voe.sx/e/abc')
  assert.equal(result.embeds[2].server, 'Byse')
  assert.equal(result.embeds[2].url, 'https://byselapuix.com/e/abc')
  assert.equal(result.downloads.length, 1)
  assert.equal(result.downloads[0].server, 'Mega')
  assert.equal(result.downloads[0].url, 'https://mega.nz/file/abc')
})

test('pickAnimeResult prioriza coincidencia por título principal', () => {
  const meta = {
    type: 'series',
    title: 'Tokyo Revengers',
    aliases: ['Tokyo Revengers', 'Tokyo Revengers: Seiya Kessen-hen'],
    season: 1,
    episode: 1
  }
  const results = [
    { id: 1, title: 'Tokyo Revengers', titleJapanese: '', slug: 'tokyo-revengers', category: 'tv-anime', episodesCount: 24, url: 'https://animeav1.com/media/tokyo-revengers/' },
    { id: 2, title: 'Tokyo Revengers: Seiya Kessen-hen', titleJapanese: '', slug: 'tokyo-revengers-seiya-kessen-hen', category: 'tv-anime', episodesCount: 12, url: 'https://animeav1.com/media/tokyo-revengers-seiya-kessen-hen/' }
  ]

  const picked = pickAnimeResult(results, meta)
  assert.ok(picked)
  // El título principal coincide exactamente con el resultado 1
  assert.equal(picked.result.id, 1)
})

test('pickAnimeResult no mezcla películas con series', () => {
  const seriesMeta = { type: 'series', title: 'Test', aliases: [], season: 1, episode: 1 }
  const movieMeta = { type: 'movie', title: 'Test', aliases: [], season: null, episode: 1 }
  const results = [
    { id: 1, title: 'Test', titleJapanese: '', slug: 'test-series', category: 'tv-anime', episodesCount: 12, url: 'https://animeav1.com/media/test-series/' },
    { id: 2, title: 'Test', titleJapanese: '', slug: 'test-movie', category: 'movie', episodesCount: 1, url: 'https://animeav1.com/media/test-movie/' }
  ]

  assert.equal(pickAnimeResult(results, seriesMeta).result.id, 1)
  assert.equal(pickAnimeResult(results, movieMeta).result.id, 2)
})

test('pickAnimeResult descarta coincidencias débiles', () => {
  const meta = { type: 'series', title: 'Naruto', aliases: [], season: 1, episode: 1 }
  const results = [{ id: 1, title: 'Bleach', titleJapanese: '', slug: 'bleach', category: 'tv-anime', episodesCount: 366, url: 'https://animeav1.com/media/bleach/' }]
  assert.equal(pickAnimeResult(results, meta), null)
})

test('isPlayerHost detecta hosts de reproductor conocidos', () => {
  assert.ok(isPlayerHost('https://player.zilla-networks.com/play/abc'))
  assert.ok(isPlayerHost('https://voe.sx/e/abc'))
  assert.ok(isPlayerHost('https://byselapuix.com/e/abc'))
  assert.ok(isPlayerHost('https://mega.nz/file/abc'))
  assert.ok(!isPlayerHost('https://example.com/video.mp4'))
  assert.ok(!isPlayerHost('https://animeav1.com/media/test/'))
})