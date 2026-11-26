'use strict'

const { loadConfig } = require('../src/config')
const { createLogger } = require('../src/logger')
const { createServices } = require('../src/index')

const BASE_URL = 'http://127.0.0.1:7000'

async function main() {
  const services = createServices(loadConfig({}), createLogger(process.env.LOG_LEVEL || 'warn'))
  const results = []

  const check = async (label, worker) => {
    const started = Date.now()
    try {
      const detail = await worker()
      results.push({ label, ok: true, detail, ms: Date.now() - started })
    } catch (error) {
      results.push({ label, ok: false, detail: error.message, ms: Date.now() - started })
    }
  }

  await check('catalogo de series', async () => {
    const metas = await services.catalog.browse({ type: 'series', skip: 0 })
    if (!metas.length) throw new Error('sin resultados')
    if (!metas[0].id.startsWith('katanime:')) throw new Error(`id inesperado: ${metas[0].id}`)
    if (!metas[0].poster) throw new Error('sin poster')
    return `${metas.length} series, primera: ${metas[0].name}`
  })

  await check('catalogo de peliculas', async () => {
    const metas = await services.catalog.browse({ type: 'movie', skip: 0 })
    if (!metas.length) throw new Error('sin resultados')
    if (metas[0].type !== 'movie') throw new Error(`tipo inesperado: ${metas[0].type}`)
    return `${metas.length} peliculas, primera: ${metas[0].name}`
  })

  await check('busqueda de series', async () => {
    const metas = await services.catalog.search({ type: 'series', query: 'naruto' })
    if (!metas.length) throw new Error('sin resultados')
    return `${metas.length} resultados, primero: ${metas[0].name}`
  })

  await check('ficha con episodios y previews', async () => {
    const meta = await services.catalog.getMeta({ type: 'series', slug: 'jujutsu-kaisen-2nd-season' })
    if (!meta) throw new Error('ficha no encontrada')
    if (!Array.isArray(meta.videos) || !meta.videos.length) throw new Error('sin videos')
    if (!meta.videos[0].thumbnail) throw new Error('sin miniatura')
    return `${meta.videos.length} episodios, id: ${meta.videos[0].id}`
  })

  await check('ficha de pelicula', async () => {
    const meta = await services.catalog.getMeta({ type: 'movie', slug: 'chainsaw-man-movie-reze-hen' })
    if (!meta) throw new Error('ficha no encontrada')
    if (meta.type !== 'movie') throw new Error(`tipo inesperado: ${meta.type}`)
    return meta.name
  })

  await check('stream directo de serie del catalogo', async () => {
    const result = await services.resolver.resolve({
      type: 'series',
      id: 'katanime:jujutsu-kaisen-2nd-season:1:1',
      baseUrl: BASE_URL
    })
    if (!result.streams.length) throw new Error('sin fuentes')
    return result.streams[0].title.replace(/\n/g, ' | ')
  })

  await check('stream directo de pelicula del catalogo', async () => {
    const result = await services.resolver.resolve({
      type: 'movie',
      id: 'katanime:chainsaw-man-movie-reze-hen',
      baseUrl: BASE_URL
    })
    if (!result.streams.length) throw new Error('sin fuentes')
    return result.streams[0].title.replace(/\n/g, ' | ')
  })

  let failures = 0
  for (const result of results) {
    const status = result.ok ? 'OK  ' : 'FAIL'
    if (!result.ok) failures += 1
    console.log(`[${status}] ${result.label} (${result.ms}ms): ${result.detail}`)
  }

  if (failures) {
    console.log(`\n${failures} comprobacion(es) fallidas.`)
    process.exitCode = 1
  }
}

main().catch((error) => {
  console.error(error.stack || error.message)
  process.exitCode = 1
})
