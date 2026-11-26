'use strict'

const { extractSeasonInfo, titleSimilarity } = require('./util')

function cumulativeEpisodesBefore(meta, season) {
  const target = Number(season)
  if (!Number.isFinite(target)) return 0
  let total = 0
  for (const [key, value] of Object.entries(meta.seasons || {})) {
    const number = Number(key)
    if (number < target) total += Number(value) || 0
  }
  return total
}

function candidateSeasonNumber(candidate, meta) {
  const info = candidate.seasonInfo || extractSeasonInfo(candidate.title)
  if (info.season != null) return info.season
  if (info.final) return meta.maxSeason ?? null
  return null
}

function scoreType(candidate, meta) {
  const type = String(candidate.type || '').toLowerCase()
  const isMovie = /\bpel[ií]cula\b|\bmovie\b|\bfilm\b/.test(type)
  const isSpecial = /\bespecial\b|\bova\b|\bona\b/.test(type)
  const isAnime = /\banime\b|\btv\b/.test(type)

  if (meta.type === 'movie') {
    if (isMovie) return 0.45
    if (isSpecial) return 0.02
    if (isAnime) return -0.22
    return 0
  }

  if (isAnime) return 0.12
  if (isMovie) return -0.35
  if (isSpecial) return -0.08
  return 0
}

function rankCandidates(candidates, meta) {
  const requestedSeason = Number(meta.season)
  const ranked = []

  for (const candidate of candidates) {
    const info = extractSeasonInfo(candidate.title)
    const candidateTitles = [candidate.title, ...(Array.isArray(candidate.altTitles) ? candidate.altTitles : [])]
      .filter(Boolean)
    let titleScore = 0

    for (const alias of meta.aliases) {
      const aliasInfo = extractSeasonInfo(alias)
      for (const candidateTitle of candidateTitles) {
        const candidateInfo = extractSeasonInfo(candidateTitle)
        titleScore = Math.max(
          titleScore,
          titleSimilarity(candidateInfo.base || candidateTitle, aliasInfo.base || alias),
          titleSimilarity(candidateTitle, alias) * 0.95
        )
      }
    }

    if (titleScore < 0.42) continue

    const candidateSeason = candidateSeasonNumber({ ...candidate, seasonInfo: info }, meta)
    let seasonScore = 0

    if (meta.type === 'movie' || !Number.isFinite(requestedSeason)) {
      seasonScore = 0
    } else if (candidateSeason == null) {
      if (requestedSeason === 1) seasonScore = 0.18
      else if (meta.totalEpisodes && candidate.total && candidate.total >= meta.totalEpisodes * 0.7) seasonScore = 0.15
    } else if (candidateSeason === requestedSeason) {
      seasonScore = 0.55
    } else {
      seasonScore = -0.9
    }

    let yearScore = 0
    if (meta.year && candidate.year) {
      const diff = Math.abs(Number(meta.year) - Number(candidate.year))
      if (diff <= 1) yearScore = 0.05
      else if (diff > 5) yearScore = -0.04
    }

    const sourceBoost = candidate.source === 'slug' ? 0.22 : 0
    const rankBoost = Number.isFinite(candidate.hitRank)
      ? Math.max(0, 0.12 - candidate.hitRank * 0.035)
      : 0

    const score = titleScore + seasonScore + scoreType(candidate, meta) + yearScore + sourceBoost + rankBoost

    if (score <= 0.2) continue

    ranked.push({
      ...candidate,
      seasonInfo: info,
      candidateSeason,
      titleScore,
      score
    })
  }

  ranked.sort((a, b) => b.score - a.score)
  return ranked
}

function looksLikeEarlierSeason(candidate, meta) {
  const info = candidate.seasonInfo || extractSeasonInfo(candidate.title)
  const candidateSeason = candidateSeasonNumber({ ...candidate, seasonInfo: info }, meta)
  if (candidateSeason != null) return false

  const season = Number(meta.season)
  const total = Number(candidate.total) || 0
  if (!Number.isFinite(season) || season <= 1 || !total) return false

  const seasonEpisodes = Number(meta.seasons?.[season]) || 0
  if (seasonEpisodes && total === seasonEpisodes) return false

  for (const [key, count] of Object.entries(meta.seasons || {})) {
    const number = Number(key)
    if (number < season && Number(count) === total) return true
  }

  const cumulative = cumulativeEpisodesBefore(meta, season)
  if (cumulative > 0 && total <= cumulative && total >= cumulative * 0.8) return true

  return false
}

function applyEpisodeCountScore(candidate, meta) {
  const total = Number(candidate.total) || 0
  const season = Number(meta.season)
  if (!total) return candidate.score - 0.1

  const seasonEpisodes = Number(meta.seasons?.[season]) || 0
  const cumulative = cumulativeEpisodesBefore(meta, season)
  let delta = 0

  if (seasonEpisodes && total === seasonEpisodes) delta += 0.3
  if (meta.totalEpisodes && total === meta.totalEpisodes) delta += 0.25
  if (seasonEpisodes && total === seasonEpisodes + 1) delta += 0.18

  if (Number.isFinite(season) && season > 1 && cumulative > 0 && total < cumulative) {
    if (seasonEpisodes && total === seasonEpisodes) delta += 0.05
    else delta -= 0.18
  }

  if (Number.isFinite(season) && season > 1 && meta.totalEpisodes && total >= meta.totalEpisodes * 0.7) {
    delta += 0.08
  }

  if (seasonEpisodes && total < seasonEpisodes * 0.5) delta -= 0.1

  return candidate.score + delta
}

function episodeNumbers(candidate, meta) {
  const season = Number(meta.season)
  const episode = Number(meta.episode)

  if (meta.type === 'movie') return [1]
  if (!Number.isFinite(episode) || episode <= 0) return []
  if (!Number.isFinite(season)) return [1]
  if (looksLikeEarlierSeason(candidate, meta)) return []

  const info = candidate.seasonInfo || extractSeasonInfo(candidate.title)
  const candidateSeason = candidate.seasonInfo
    ? candidateSeasonNumber(candidate, meta)
    : candidateSeasonNumber({ ...candidate, seasonInfo: info }, meta)

  if (info.season != null && info.season !== season) return []
  if (info.final && candidateSeason != null && candidateSeason !== season) return []

  const total = Number(candidate.total) || null
  const cumulative = cumulativeEpisodesBefore(meta, season)
  const part = Number(info.part || info.cour) || 1
  const partOffset = Number(candidate.partOffset) || 0
  const numbers = []

  const add = (value) => {
    const number = Math.round(Number(value))
    if (!Number.isFinite(number) || number < 1) return
    if (total && number > total) return
    if (!numbers.includes(number)) numbers.push(number)
  }

  const explicitMatch = candidateSeason === season
  const noMarker = candidateSeason == null

  if (part > 1 && partOffset > 0 && (explicitMatch || (noMarker && total && total < cumulative))) {
    add(episode - partOffset)
  }

  if (explicitMatch) {
    add(episode)
  } else if (noMarker && season === 1) {
    add(episode)
    add(cumulative + episode)
  } else if (noMarker) {
    const absolute = cumulative + episode
    if (!total || total >= absolute) add(absolute)
    if (total && total < cumulative) add(episode)
    if (part > 1 && partOffset === 0) add(episode)
  }

  return numbers
}

module.exports = {
  applyEpisodeCountScore,
  candidateSeasonNumber,
  cumulativeEpisodesBefore,
  episodeNumbers,
  looksLikeEarlierSeason,
  rankCandidates,
  scoreType
}
