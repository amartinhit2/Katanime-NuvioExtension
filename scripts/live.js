'use strict'

const { loadConfig } = require('../src/config')
const { createLogger } = require('../src/logger')
const { createServices } = require('../src/index')

const CASES = [
  { type: 'series', id: 'tt0409591:1:1', label: 'Naruto S1E1' },
  { type: 'series', id: 'tt0409591:2:1', label: 'Naruto S2E1 (absoluto 36)' },
  { type: 'series', id: 'tt12343534:1:1', label: 'Jujutsu Kaisen S1E1' },
  { type: 'series', id: 'tt12343534:2:1', label: 'Jujutsu Kaisen S2E1' },
  { type: 'series', id: 'tt12343534:3:1', label: 'Jujutsu Kaisen S3E1' },
  { type: 'series', id: 'tt0388629:1:1', label: 'One Piece S1E1' },
  { type: 'series', id: 'tt2560140:2:1', label: 'Attack on Titan S2E1' },
  { type: 'movie', id: 'tt5311514', label: 'Your Name (pelicula)' },
  { type: 'series', id: 'mal:21:1:1', label: 'One Piece MAL S1E1' },
  { type: 'series', id: 'anilist:16498:1:1', label: 'Attack on Titan AniList S1E1' }
]

async function main() {
  const filter = process.argv[2]
  const config = loadConfig({})
  const logger = createLogger(process.env.LOG_LEVEL || 'warn')
  const services = createServices(config, logger)

  const cases = filter
    ? CASES.filter((item) => item.id.includes(filter) || item.label.toLowerCase().includes(filter.toLowerCase()))
    : CASES

  let failures = 0

  for (const item of cases) {
    const started = Date.now()
    try {
      const result = await services.resolver.resolve({
        type: item.type,
        id: item.id,
        baseUrl: 'http://127.0.0.1:7000',
        debug: true
      })

      const meta = result.debug?.meta
      console.log(`\n=== ${item.label} [${item.type} ${item.id}] ===`)
      console.log(`meta: ${meta?.title || '?'} (${meta?.year || '?'}) source=${meta?.source || '?'} aliases=${meta?.aliases?.length || 0}`)
      console.log(`tiempo: ${Date.now() - started}ms, fuentes: ${result.streams.length}`)

      for (const stream of result.streams) {
        console.log(`- ${stream.name}: ${String(stream.title || '').replace(/\n/g, ' | ')}`)
        console.log(`  URL: ${stream.url || stream.externalUrl}`)
      }

      if (result.debug?.candidates) {
        console.log('candidatos:')
        for (const candidate of result.debug.candidates.slice(0, 4)) {
          console.log(`  * ${candidate.score} ${candidate.title} [total=${candidate.total} s=${candidate.season} nums=${JSON.stringify(candidate.numbers)}] ${candidate.url}`)
        }
      }

      if (!result.streams.length) failures += 1
    } catch (error) {
      failures += 1
      console.log(`\n=== ${item.label} [${item.type} ${item.id}] ===`)
      console.log(`ERROR: ${error.stack || error.message}`)
    }
  }

  if (failures) {
    console.log(`\n${failures} caso(s) sin fuentes.`)
    process.exitCode = 1
  }
}

main()
