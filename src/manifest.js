'use strict'

function buildManifest(baseUrl, packageJson) {
  const catalogExtra = [
    { name: 'search', isRequired: false },
    { name: 'skip', isRequired: false }
  ]

  return {
    id: 'community.nuvio.katanime-mega',
    version: packageJson.version || '1.0.0',
    name: 'Katanime Mega',
    description: 'Catalogo de anime de Katanime con episodios y previews, ademas de fuentes multi-host (Mega, VOE, FileMoon, Mp4Upload, Streamtape, LuluStream, Hexupload, Doodstream, Mediafire y AnimeYT) para Nuvio/Stremio.',
    logo: `${baseUrl}/logo.svg`,
    resources: ['catalog', 'meta', 'stream'],
    types: ['series', 'movie'],
    catalogs: [
      {
        type: 'series',
        id: 'katanime-series',
        name: 'Katanime · Series',
        extra: catalogExtra,
        extraSupported: ['search', 'skip']
      },
      {
        type: 'movie',
        id: 'katanime-movies',
        name: 'Katanime · Peliculas',
        extra: catalogExtra,
        extraSupported: ['search', 'skip']
      }
    ],
    idPrefixes: ['tt', 'kitsu', 'mal', 'anilist', 'tmdb', 'katanime'],
    behaviorHints: {
      configurable: false
    }
  }
}

module.exports = { buildManifest }
