'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')

const {
  absoluteUrl,
  parseEmbeddedPlayers,
  parseEpisodeCards,
  parsePlayerTabs,
  parseSearchResults,
  pickAnimeResult
} = require('../src/animeyt')

test('parseSearchResults normaliza la respuesta de la API', () => {
  const json = {
    results: [
      {
        id: 116063,
        title: 'Tokyo Revengers: Santen Sensou-hen',
        title_english: 'Tokyo Revengers: War of the Three Titan Arc',
        type: 'TV',
        status: 'Próximo',
        season: 'Otoño 2026',
        rating: 9.5,
        url: 'https://animeyt.cc/tv/tokyo-revengers-santen-sensou-hen/',
        image: 'https://animeyt.cc/wp-content/uploads/poster.webp'
      },
      { id: 0, title: '', url: '' }
    ]
  }

  const results = parseSearchResults(json)
  assert.equal(results.length, 1)
  assert.equal(results[0].id, 116063)
  assert.equal(results[0].title, 'Tokyo Revengers: Santen Sensou-hen')
  assert.equal(results[0].titleEnglish, 'Tokyo Revengers: War of the Three Titan Arc')
  assert.equal(results[0].type, 'TV')
})

test('parseEpisodeCards extrae número y URL de series y películas', () => {
  const html = `
    <article class="aniyt-episode-card" data-episode-id="120342">
      <a class="aniyt-episode-media" href="https://animeyt.cc/120342/anime/tokyo-revengers-santen-sensou-hen-capitulo-10/" aria-label="Ver Tokyo Revengers: Santen Sensou-hen, episodio 10: Escalofriante">
        <span class="aniyt-card-code">EP 10</span>
      </a>
      <h3 class="aniyt-episode-card-title"><a href="https://animeyt.cc/120342/anime/tokyo-revengers-santen-sensou-hen-capitulo-10/">Escalofriante</a></h3>
    </article>
    <article class="aniyt-episode-card" data-episode-id="28882">
      <a class="aniyt-episode-media" href="https://animeyt.cc/28882/anime/suzume-no-tojimari-2023-es/" aria-label="Ver Suzume no Tojimari, episodio 1">
        <span class="aniyt-card-code">EP 1</span>
      </a>
      <h3 class="aniyt-episode-card-title"><a href="https://animeyt.cc/28882/anime/suzume-no-tojimari-2023-es/">Suzume no Tojimari</a></h3>
    </article>`

  const cards = parseEpisodeCards(html)
  assert.equal(cards.length, 2)

  const series = cards.find((card) => card.id === 120342)
  assert.equal(series.numero, 10)
  assert.equal(series.title, 'Escalofriante')
  assert.equal(series.url, 'https://animeyt.cc/120342/anime/tokyo-revengers-santen-sensou-hen-capitulo-10/')

  const movie = cards.find((card) => card.id === 28882)
  assert.equal(movie.numero, 1)
  assert.equal(movie.url, 'https://animeyt.cc/28882/anime/suzume-no-tojimari-2023-es/')
})

test('parseEpisodeCards tolera URLs escapadas con \\/', () => {
  const html = '<article data-episode-id="1"><a href="https:\\/\\/animeyt.cc\\/1\\/anime\\/foo-capitulo-3\\/" aria-label="Ver Foo, episodio 3">x</a></article>'
  const cards = parseEpisodeCards(html)
  assert.equal(cards.length, 1)
  assert.equal(cards[0].numero, 3)
  assert.equal(cards[0].url, 'https://animeyt.cc/1/anime/foo-capitulo-3/')
})

test('parsePlayerTabs lee los reproductores del contenedor Mytsumi', () => {
  const html = `
    <button type="button" data-player-url="https://bysesukior.com/e/abc" data-player-kind="iframe" data-player-label="Byse" title="Byse · 720p">1</button>
    <button data-player-label="Omega" data-player-kind="video" data-player-url="https://archive.org/download/x/y.mp4" title="Omega · 1080p">2</button>
    <button data-player-url='https://mega.nz/embed/Zz#key' data-player-label='MEGA'>3</button>`

  const players = parsePlayerTabs(html)
  assert.equal(players.length, 3)
  assert.deepEqual(players[0], { url: 'https://bysesukior.com/e/abc', kind: 'iframe', label: 'Byse', quality: '720p' })
  assert.equal(players[1].kind, 'video')
  assert.equal(players[1].quality, '1080p')
  assert.equal(players[2].label, 'MEGA')
  assert.equal(players[2].url, 'https://mega.nz/embed/Zz#key')
})

test('parseEmbeddedPlayers recoge iframes, ignora imágenes y normaliza //', () => {
  const html = `
    <iframe data-src="about:blank"></iframe>
    <iframe data-src="https://mega.nz/embed/abc#def"></iframe>
    <iframe src="//ok.ru/videoembed/123"></iframe>
    <iframe src="https://www.burstcloud.co/embed/abc/file.mp4"></iframe>
    <iframe src="https://archive.org/download/x/y.mp4"></iframe>
    <img data-src="https://animeyt.cc/wp-content/uploads/poster.jpg" />
    <iframe src="https://animeyt.cc/wp-content/themes/aniyt/logo.png"></iframe>`

  const players = parseEmbeddedPlayers(html)
  const urls = players.map((player) => player.url)
  assert.ok(urls.includes('https://mega.nz/embed/abc#def'))
  assert.ok(urls.includes('https://ok.ru/videoembed/123'))
  assert.ok(urls.includes('https://www.burstcloud.co/embed/abc/file.mp4'))
  assert.ok(!urls.some((url) => /wp-content/.test(url)))
  assert.ok(!urls.includes('about:blank'))

  const direct = players.find((player) => /archive\.org/.test(player.url))
  assert.equal(direct.kind, 'video')
  const embed = players.find((player) => /burstcloud/.test(player.url))
  assert.equal(embed.kind, 'iframe')
})

test('absoluteUrl resuelve protocolo relativo y rechaza esquemas raros', () => {
  assert.equal(absoluteUrl('//ok.ru/videoembed/1'), 'https://ok.ru/videoembed/1')
  assert.equal(absoluteUrl('javascript:alert(1)'), null)
  assert.equal(absoluteUrl('data:image/png;base64,xx'), null)
  assert.equal(absoluteUrl('/tv/foo/'), 'https://animeyt.cc/tv/foo/')
})

test('pickAnimeResult prioriza el alias de temporada correcto', () => {
  const meta = {
    type: 'series',
    title: 'Tokyo Revengers',
    aliases: ['Tokyo Revengers', 'Tokyo Revengers: Tenjiku-hen'],
    season: 2,
    episode: 1
  }
  const results = [
    { id: 1, title: 'Tokyo Revengers', titleEnglish: '', type: 'TV', url: 'https://animeyt.cc/tv/tokyo-revengers/' },
    { id: 2, title: 'Tokyo Revengers: Tenjiku-hen', titleEnglish: '', type: 'TV', url: 'https://animeyt.cc/tv/tokyo-revengers-tenjiku-hen/' }
  ]

  const picked = pickAnimeResult(results, meta)
  assert.ok(picked)
  assert.equal(picked.result.id, 2)
})

test('pickAnimeResult no mezcla películas con series y viceversa', () => {
  const seriesMeta = { type: 'series', title: 'Suzume', aliases: [], season: 1, episode: 1 }
  const movieMeta = { type: 'movie', title: 'Suzume', aliases: [], season: null, episode: 1 }
  const results = [
    { id: 1, title: 'Suzume', titleEnglish: '', type: 'TV', url: 'https://animeyt.cc/tv/suzume/' },
    { id: 2, title: 'Suzume', titleEnglish: '', type: 'Película', url: 'https://animeyt.cc/pelicula/suzume/' }
  ]

  assert.equal(pickAnimeResult(results, seriesMeta).result.id, 1)
  assert.equal(pickAnimeResult(results, movieMeta).result.id, 2)
})

test('pickAnimeResult descarta coincidencias débiles', () => {
  const meta = { type: 'series', title: 'Naruto', aliases: [], season: 1, episode: 1 }
  const results = [{ id: 1, title: 'Bleach', titleEnglish: '', type: 'TV', url: 'https://animeyt.cc/tv/bleach/' }]
  assert.equal(pickAnimeResult(results, meta), null)
})
