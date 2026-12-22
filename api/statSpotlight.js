import { MLB_LEAGUE_AVERAGES } from '../src/constants/leagueAverages.js'
import { AI_SYSTEM_PROMPT } from '../src/constants/statContextVoice.js'

// Google rotates Flash models periodically — update this single constant when they do.
const GEMINI_MODEL = 'gemini-3.6-flash'

const TOP_N = 5

// NOTE: In-memory rate limiting. Serverless functions may run across multiple
// instances that don't share memory, so this limits per-instance rather than
// globally. A production version would use Vercel KV (Redis-backed) for
// cross-instance rate limiting.
const rateLimitMap = new Map()
const RATE_LIMIT_MAX = 10
const RATE_LIMIT_WINDOW_MS = 60 * 1000

function isRateLimited(ip) {
  const now = Date.now()
  const timestamps = rateLimitMap.get(ip) ?? []
  const recent = timestamps.filter(t => now - t < RATE_LIMIT_WINDOW_MS)
  if (recent.length >= RATE_LIMIT_MAX) return true
  rateLimitMap.set(ip, [...recent, now])
  return false
}

// Returns 0-based week number within the year. Used to rotate the featured player
// weekly without a database — deterministic within a week, changes each Monday.
function getWeekOfYear() {
  const now = new Date()
  const startOfYear = new Date(now.getFullYear(), 0, 1)
  return Math.floor((now - startOfYear) / (7 * 24 * 60 * 60 * 1000))
}

function buildSpotlightMessage(playerInfo, opsValue, opsRank, hittingStatMap) {
  const avgs = MLB_LEAGUE_AVERAGES
  const name = playerInfo.fullName
  const position = playerInfo.primaryPosition?.name ?? 'Unknown'
  const team = playerInfo.currentTeam?.name ?? 'Unknown'
  const age = playerInfo.currentAge

  const lines = [
    `Context: This player is currently ranked #${opsRank} in MLB in OPS for the 2026 season.`,
    `Player: ${name}, ${position}, ${team}, Age ${age}`,
    '',
    'HITTING STATS (2026 season):',
    `  OPS: ${opsValue} (MLB avg: ${avgs.hitting.ops}) ← current OPS rank #${opsRank}`,
    `  Batting Average: ${hittingStatMap.avg ?? 'N/A'} (MLB avg: ${avgs.hitting.avg})`,
    `  On-Base %: ${hittingStatMap.obp ?? 'N/A'} (MLB avg: ${avgs.hitting.obp})`,
    `  Home Runs: ${hittingStatMap.hr ?? 'N/A'} (MLB avg at midseason: ${avgs.hitting.hr})`,
    `  RBI: ${hittingStatMap.rbi ?? 'N/A'} (MLB avg at midseason: ${avgs.hitting.rbi})`,
    `  Stolen Bases: ${hittingStatMap.sb ?? 'N/A'} (MLB avg at midseason: ${avgs.hitting.sb})`,
    '',
    "Write 2-3 sentences for a casual fan explaining why this player's 2026 season stands out and what their OPS ranking means in context.",
  ]

  return lines.join('\n')
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  const ip = req.headers['x-forwarded-for']?.split(',')[0].trim()
    ?? req.socket?.remoteAddress
    ?? 'unknown'

  if (isRateLimited(ip)) {
    return res.status(429).json({ error: 'Too many requests. Try again in a minute.' })
  }

  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) {
    return res.status(503).json({ error: 'Spotlight unavailable' })
  }

  try {
    // Fetch the top OPS leaders for 2026
    const leadersRes = await fetch(
      'https://statsapi.mlb.com/api/v1/stats/leaders?leaderCategories=onBasePlusSlugging&season=2026&sportId=1&statGroup=hitting&limit=5'
    )
    const leadersData = await leadersRes.json()
    const leaders = leadersData.leagueLeaders?.[0]?.leaders ?? []

    if (leaders.length === 0) {
      return res.status(404).json({ error: 'No leaders data available' })
    }

    // Rotate through the top N leaders by week — deterministic within a week,
    // changes weekly without needing a database.
    const pool = leaders.slice(0, TOP_N)
    const featured = pool[getWeekOfYear() % pool.length]

    const playerId = featured.person?.id
    const opsValue = featured.value
    const opsRank  = featured.rank

    if (!playerId) {
      return res.status(404).json({ error: 'Featured player data missing' })
    }

    // Fetch full player info and season stats — same endpoints as api/player.js
    const [infoRes, statsRes] = await Promise.all([
      fetch(`https://statsapi.mlb.com/api/v1/people/${playerId}?hydrate=currentTeam`),
      fetch(`https://statsapi.mlb.com/api/v1/people/${playerId}/stats?stats=season&season=2026&group=hitting`),
    ])
    const infoData  = await infoRes.json()
    const statsData = await statsRes.json()

    const playerInfo = infoData.people?.[0]
    if (!playerInfo) return res.status(404).json({ error: 'Player not found' })

    const hittingRaw = statsData.stats?.[0]?.splits?.[0]?.stat
    if (!hittingRaw) return res.status(404).json({ error: 'No hitting stats available' })

    const hittingStatMap = {
      avg: hittingRaw.avg,
      obp: hittingRaw.obp,
      ops: hittingRaw.ops,
      hr:  hittingRaw.homeRuns,
      rbi: hittingRaw.rbi,
      sb:  hittingRaw.stolenBases,
    }

    const userMessage = buildSpotlightMessage(playerInfo, opsValue, opsRank, hittingStatMap)

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: AI_SYSTEM_PROMPT }],
          },
          contents: [
            { role: 'user', parts: [{ text: userMessage }] },
          ],
          generationConfig: {
            maxOutputTokens: 800,
            thinkingConfig: { thinkingLevel: 'minimal' },
          },
        }),
      }
    )

    if (!geminiRes.ok) {
      return res.status(502).json({ error: 'Spotlight unavailable' })
    }

    const geminiData = await geminiRes.json()
    const blurb = geminiData.candidates?.[0]?.content?.parts?.[0]?.text ?? null

    if (!blurb) return res.status(502).json({ error: 'Spotlight unavailable' })

    res.setHeader('Cache-Control', 'no-store, max-age=0')
    res.status(200).json({
      player: {
        id:       playerId,
        name:     playerInfo.fullName,
        team:     playerInfo.currentTeam?.name ?? 'Unknown',
        position: playerInfo.primaryPosition?.name ?? 'Unknown',
      },
      headlineStat: {
        label: 'OPS',
        value: opsValue,
        rank:  opsRank,
      },
      blurb,
    })

  } catch (err) {
    res.status(500).json({ error: 'Internal server error' })
  }
}
