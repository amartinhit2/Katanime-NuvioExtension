'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {
  buildCatalogMeta,
  buildVideos,
  classifyItemType,
  KatanimeCatalog,
  parseCatalogExtra,
  slugFromCatalogId
} = require('../src/catalog')
const { parseAnimePage, parseListingHtml } = require('../src/katanime')
const { parseMediaId } = require('../src/resolver')

const LISTING_HTML = `
<div id="article-div">
  <div class="_135yj full _2FQAt _2mJki">
    <a href="https://katanime.net/anime/one-piece/" itemprop="url">
      <div class="_1-8M9 YJV0_">
        <img data-src="https://kata.ntr-files.online/assets/thumbs/imagen/one-piece-1729452056.webp"
             src="https://kata.ntr-files.online/assets/default.gif" alt="One Piece" itemprop="image">
      </div>
      <span class="_2y8kd etag tag1">Anime</span>
    </a>
    <div class="_2NNxg"><a href="https://katanime.net/anime/one-piece/">One Piece</a></div>
    <div class="_2y8kd"> 1999 - En emision </div>
  </div>
  <div class="_135yj full _2FQAt _2mJki">
    <a href="https://katanime.net/anime/chainsaw-man-movie-reze-hen/" itemprop="url">
      <div class="_1-8M9 YJV0_">
        <img data-src="https://kata.ntr-files.online/assets/thumbs/imagen/chainsaw-man-movie-reze-hen-1765213670.webp"
             src="https://kata.ntr-files.online/assets/default.gif" alt="Chainsaw Man Movie: Reze-hen" itemprop="image">
      </div>
      <span class="_2y8kd etag tag5">Pelicula</span>
    </a>
    <div class="_2NNxg"><a href="https://katanime.net/anime/chainsaw-man-movie-reze-hen/">Chainsaw Man Movie: Reze-hen</a></div>
    <div class="_2y8kd"> 2025 - Finalizado </div>
  </div>
</div>`

const ANIME_HTML = `
<meta property="og:image" content="https://kata.ntr-files.online/assets/original/portada/naruto-1638382620.webp">
<meta property="og:description" content="La historia transcurre en un mundo dominado por aldeas ninja.">
<section class="anime-hero">
  <div class="hero-backdrop" style="background-image: url('https://kata.ntr-files.online/assets/original/portada/naruto-1638382620.webp');"></div>
  <div class="hero-content">
    <div class="hero-cover">
      <img class="lozad" data-src="https://kata.ntr-files.online/assets/original/imagen/naruto-1638381930.webp"
           src="https://kata.ntr-files.online/assets/default.gif">
    </div>
    <div class="hero-info">
      <h1 class="anime-title">Naruto</h1>
      <div class="anime-meta">
        <span class="badge badge-type">Anime</span>
        <span class="badge badge-status">Finalizado</span>
        <span class="meta-text"> Otoño 2002 </span>
        <span class="meta-text">•</span>
        <span class="meta-text">220/220 Capítulos </span>
      </div>
    </div>
  </div>
</section>
<section class="anime-details">
  <div class="details-grid">
    <div class="detail-item">
      <span class="detail-label">Puntuación</span>
      <span class="detail-value">8.1</span>
    </div>
  </div>
</section>
<p class="anime-synopsis"> La historia transcurre en un mundo dominado por aldeas ninja. </p>
<a class="genre-tag" href="https://katanime.net/animes/accion">Acción</a>
<a class="genre-tag" href="https://katanime.net/animes/shonen">Shōnen</a>`

test('parseListingHtml extrae póster, tipo, año y estado', () => {
  const items = parseListingHtml(LISTING_HTML, 'https://katanime.net')
  assert.equal(items.length, 2)
  assert.equal(items[0].title, 'One Piece')
  assert.equal(items[0].slug, 'one-piece')
  assert.equal(items[0].poster, 'https://kata.ntr-files.online/assets/thumbs/imagen/one-piece-1729452056.webp')
  assert.equal(items[0].year, 1999)
  assert.equal(items[0].status, 'En emision')
  assert.equal(classifyItemType(items[0]), 'series')
  assert.equal(items[1].year, 2025)
  assert.equal(items[1].status, 'Finalizado')
  assert.equal(classifyItemType(items[1]), 'movie')
})

test('parseAnimePage extrae póster, backdrop, sinopsis, estado y total', () => {
  const parsed = parseAnimePage(ANIME_HTML, 'https://katanime.net/anime/naruto/', 'https://katanime.net')
  assert.equal(parsed.title, 'Naruto')
  assert.equal(parsed.poster, 'https://kata.ntr-files.online/assets/original/imagen/naruto-1638381930.webp')
  assert.equal(parsed.backdrop, 'https://kata.ntr-files.online/assets/original/portada/naruto-1638382620.webp')
  assert.match(parsed.description, /aldeas ninja/)
  assert.deepEqual(parsed.genres, ['Acción', 'Shōnen'])
  assert.equal(parsed.status, 'Finalizado')
  assert.equal(parsed.episodesTotal, 220)
  assert.equal(parsed.rating, '8.1')
  assert.equal(parsed.year, 2002)
})

test('buildCatalogMeta crea videos con preview y temporada 1', () => {
  const anime = {
    title: 'Naruto',
    poster: 'https://example.com/poster.webp',
    backdrop: 'https://example.com/backdrop.webp',
    description: 'Sinopsis',
    year: 2002
  }
  const episodes = [
    { numero: '1', thumb: 'https://example.com/1.webp' },
    { numero: '2', thumb: 'https://example.com/2.webp' },
    { numero: '2.5', thumb: 'https://example.com/2-5.webp' }
  ]

  const meta = buildCatalogMeta({ type: 'series', slug: 'naruto', anime, episodes })
  assert.equal(meta.id, 'katanime:naruto')
  assert.equal(meta.type, 'series')
  assert.equal(meta.name, 'Naruto')
  assert.equal(meta.poster, anime.poster)
  assert.equal(meta.background, anime.backdrop)
  assert.equal(meta.videos.length, 3)
  assert.deepEqual(meta.videos.map((video) => video.id), [
    'katanime:naruto:1:1',
    'katanime:naruto:1:2',
    'katanime:naruto:1:2.5'
  ])
  assert.deepEqual(meta.videos.map((video) => video.episode), [1, 2, 3])
  assert.equal(meta.videos[0].thumbnail, 'https://example.com/1.webp')
  assert.equal(meta.videos[0].season, 1)
})

test('buildVideos evita números de episodio duplicados', () => {
  const videos = buildVideos('x', [
    { numero: '1' },
    { numero: '1' },
    { numero: 'otro' }
  ], 'X')

  assert.deepEqual(videos.map((video) => video.episode), [1, 2])
  assert.deepEqual(videos.map((video) => video.id), [
    'katanime:x:1:1',
    'katanime:x:1:otro'
  ])
})

test('buildCatalogMeta omite videos en películas', () => {
  const meta = buildCatalogMeta({
    type: 'movie',
    slug: 'kimi-no-na-wa',
    anime: { title: 'Your Name', poster: 'https://example.com/p.webp' },
    episodes: [{ numero: '1' }]
  })
  assert.equal(meta.type, 'movie')
  assert.equal(meta.videos, undefined)
})

test('parseCatalogExtra acepta pares, JSON y query string', () => {
  assert.deepEqual(parseCatalogExtra('search=naruto&skip=21'), { search: 'naruto', skip: '21' })
  assert.deepEqual(parseCatalogExtra('{"search":"one piece","skip":0}'), { search: 'one piece', skip: '0' })
  assert.deepEqual(parseCatalogExtra('naruto', null), { search: 'naruto' })
  assert.deepEqual(
    parseCatalogExtra(undefined, new URLSearchParams('search=jujutsu&skip=42')),
    { search: 'jujutsu', skip: '42' }
  )
  assert.deepEqual(
    parseCatalogExtra(undefined, new URLSearchParams(`extra=${encodeURIComponent('{"search":"bleach","skip":"3"}')}`)),
    { search: 'bleach', skip: '3' }
  )
})

test('slugFromCatalogId acepta la ficha y el episodio', () => {
  assert.equal(slugFromCatalogId('katanime:naruto'), 'naruto')
  assert.equal(slugFromCatalogId('katanime:jujutsu-kaisen-tv:1:3'), 'jujutsu-kaisen-tv')
  assert.equal(slugFromCatalogId('tt0409591'), null)
})

test('parseMediaId reconoce los IDs del catálogo Katanime', () => {
  assert.deepEqual(parseMediaId('katanime:naruto'), {
    base: 'katanime:naruto',
    prefix: 'katanime',
    season: null,
    episode: null
  })
  assert.deepEqual(parseMediaId('katanime:naruto:1:3'), {
    base: 'katanime:naruto',
    prefix: 'katanime',
    season: 1,
    episode: 3
  })
})

test('KatanimeCatalog.search prioriza coincidencias exactas y filtra por tipo', async () => {
  const catalog = new KatanimeCatalog({
    config: { baseUrl: 'https://katanime.net', maxEpisodePages: 60 },
    http: {},
    cache: { wrap: async (key, ttl, resolver) => resolver() },
    logger: { warn() {}, debug() {} },
    katanime: {
      baseUrl: 'https://katanime.net',
      search: async () => [
        {
          title: 'Boruto: Naruto Next Generations',
          slug: 'boruto-naruto-next-generations',
          type: 'Anime',
          year: 2017,
          poster: 'https://example.com/boruto.webp'
        },
        {
          title: 'Naruto',
          slug: 'naruto',
          type: 'Anime',
          year: 2002,
          poster: 'https://example.com/naruto.webp'
        },
        {
          title: 'Naruto Movie 1',
          slug: 'naruto-movie-1',
          type: 'Pelicula',
          year: 2004,
          poster: 'https://example.com/movie.webp'
        }
      ]
    }
  })

  const results = await catalog.search({ type: 'series', query: 'naruto' })
  assert.deepEqual(results.map((item) => item.id), [
    'katanime:naruto',
    'katanime:boruto-naruto-next-generations'
  ])
  assert.ok(results.every((item) => item.type === 'series'))
})

test('KatanimeCatalog.browse mapea skip a la pagina de Katanime', async () => {
  const requested = []
  const catalog = new KatanimeCatalog({
    config: { baseUrl: 'https://katanime.net', maxEpisodePages: 60 },
    http: {},
    cache: {
      wrap: async (key, ttl, resolver) => resolver()
    },
    logger: { warn() {}, debug() {} },
    katanime: { baseUrl: 'https://katanime.net' }
  })

  catalog.fetchListing = async (path) => {
    requested.push(path)
    return [{
      title: 'Naruto',
      slug: 'naruto',
      type: 'Anime',
      year: 2002,
      poster: 'https://example.com/naruto.webp',
      status: 'Finalizado'
    }, {
      title: 'One Piece',
      slug: 'one-piece',
      type: 'Anime',
      year: 1999,
      poster: 'https://example.com/one-piece.webp',
      status: 'En emision'
    }]
  }

  const results = await catalog.browse({ type: 'series', skip: 21 })
  assert.match(requested[0], /p=2/)
  assert.equal(results.length, 2)
  assert.equal(results[0].id, 'katanime:naruto')
})

