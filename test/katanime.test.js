'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {
  decryptPlayer,
  normalizeMegaUrl,
  parseAnimePage,
  parseEpisodePage,
  parsePlayersFromEpisodeHtml,
  parseSearchHtml
} = require('../src/katanime')

const SEARCH_HTML = `
<div id="resultados">
  <div class="_135yj _2FQAt full _2mJki">
    <a href="https://katanime.net/anime/jujutsu-kaisen-tv/" itemprop="url" class="_1A2Dc _38LRT">
      <div class="_1-8M9 YJV0_"><img src="x.webp" alt="Jujutsu Kaisen" itemprop="image" class="EB2Aw _eoev"></div>
      <span class="_2y8kd etag tag1">Anime</span>
    </a>
    <div class="_2NNxg"><a href="https://katanime.net/anime/jujutsu-kaisen-tv/" class="_1A2Dc _2uHIS">Jujutsu Kaisen</a></div>
  </div>
  <div class="_135yj _2FQAt full _2mJki">
    <a href="https://katanime.net/anime/jujutsu-kaisen-0-movie/" itemprop="url">
      <img src="y.webp" alt="Jujutsu Kaisen 0 Movie">
      <span class="_2y8kd etag tag1">Pelicula</span>
    </a>
  </div>
</div>`

test('parseSearchHtml extrae titulo, tipo, slug y url', () => {
  const results = parseSearchHtml(SEARCH_HTML, 'https://katanime.net')
  assert.equal(results.length, 2)
  assert.deepEqual(
    results.map((result) => result.title),
    ['Jujutsu Kaisen', 'Jujutsu Kaisen 0 Movie']
  )
  assert.equal(results[0].slug, 'jujutsu-kaisen-tv')
  assert.equal(results[0].type, 'Anime')
  assert.equal(results[1].type, 'Pelicula')
  assert.equal(results[0].url, 'https://katanime.net/anime/jujutsu-kaisen-tv/')
})

test('normalizeMegaUrl acepta embed, file y enlaces antiguos', () => {
  assert.equal(
    normalizeMegaUrl('https://mega.nz/embed/NY9lgSaK#Mu3ijzJZJsGu7QZ12-o0R0LeCZxgVn7P61Cthw08cvk'),
    'https://mega.nz/file/NY9lgSaK#Mu3ijzJZJsGu7QZ12-o0R0LeCZxgVn7P61Cthw08cvk'
  )
  assert.equal(
    normalizeMegaUrl('https://mega.nz/#!NY9lgSaK!Mu3ijzJZJsGu7QZ12-o0R0LeCZxgVn7P61Cthw08cvk'),
    'https://mega.nz/file/NY9lgSaK#Mu3ijzJZJsGu7QZ12-o0R0LeCZxgVn7P61Cthw08cvk'
  )
  assert.equal(normalizeMegaUrl('https://example.com/video.mp4'), null)
  assert.equal(normalizeMegaUrl(''), null)
})

test('decryptPlayer desencripta un payload real de Katanime', () => {
  const payload = {
    ct: 'FAwxJfTR/t3id/jQ0ME80NoUF92xTlRJuPAyJpXm5MsL6lo0z6Qqaq3mSfwqb+CrrI/Qb1yuq4tgQDRQZs5mx2rXZUsw94bAA6eG5j1P4yS/R9PRuToW9a44zPJ9GMn8',
    iv: 'b371071e883f252498adc5e5ca55e5a2',
    s: 'e5ef9297d9499224'
  }

  const url = decryptPlayer(payload)
  assert.equal(
    url,
    'https://mega.nz/embed/NY9lgSaK#Mu3ijzJZJsGu7QZ12-o0R0LeCZxgVn7P61Cthw08cvk'
  )
})

test('parsePlayersFromEpisodeHtml lee todos los reproductores', () => {
  const html = `
    <a class="play-video cap" data-down="true" data-player="AAA" data-player-name="Mega">Mega</a>
    <a class="play-video cap" data-player="BBB" data-player-name="VOE">VOE</a>
    <a class="play-video cap" data-player="AAA" data-player-name="Mega">Mega repetido</a>`

  const players = parsePlayersFromEpisodeHtml(html)
  assert.deepEqual(players.map((player) => player.name), ['Mega', 'VOE'])
  assert.equal(players[0].encrypted, 'AAA')
})

test('parseAnimePage obtiene titulo, tipo, año y titulo alterno', () => {
  const html = `
    <h1 class="anime-title">Jujutsu Kaisen</h1>
    <div class="anime-meta">
      <span class="badge badge-type">Anime</span>
      <span class="meta-text"> Otoño 2020 </span>
    </div>
    <span class="detail-label">Título alterno</span>
    <span class="detail-value">Jujutsu Kaisen</span>`

  const parsed = parseAnimePage(html, 'https://katanime.net/anime/jujutsu-kaisen-tv/', 'https://katanime.net')
  assert.equal(parsed.title, 'Jujutsu Kaisen')
  assert.equal(parsed.type, 'Anime')
  assert.equal(parsed.year, 2020)
  assert.equal(parsed.slug, 'jujutsu-kaisen-tv')
  assert.deepEqual(parsed.altTitles, ['Jujutsu Kaisen'])
})

test('parseEpisodePage obtiene reproductores y metadatos', () => {
  const html = `
    <h2 class="player-subtitle sub_tag">Episodio 1</h2>
    <h1 class="cap_title ajp" data-id="6">Jujutsu Kaisen</h1>
    <a class="play-video cap" data-player="AAA" data-player-name="Mega">Mega</a>
    <a class="play-video cap" data-player="BBB" data-player-name="VOE">VOE</a>`

  const parsed = parseEpisodePage(html)
  assert.equal(parsed.animeTitle, 'Jujutsu Kaisen')
  assert.equal(parsed.episodeLabel, 'Episodio 1')
  assert.equal(parsed.players.length, 2)
  assert.deepEqual(parsed.directMega, [])
})
