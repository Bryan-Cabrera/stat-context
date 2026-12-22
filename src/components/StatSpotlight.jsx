import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { getStatSpotlight } from '../services/mlbApi'

function StatSpotlight() {
  const [spotlight, setSpotlight] = useState(null)
  const [loading, setLoading]     = useState(true)
  const navigate = useNavigate()

  useEffect(() => {
    async function fetchSpotlight() {
      try {
        const data = await getStatSpotlight()
        setSpotlight(data)
      } catch {
        setSpotlight(null)
      } finally {
        setLoading(false)
      }
    }
    fetchSpotlight()
  }, [])

  return (
    <div className="mt-12">
      <div className="flex items-center gap-3 mb-4">
        <h2 className="text-xl font-bold">StatSpotlight</h2>
        <span className="text-xs font-medium bg-blue-900/60 text-blue-300 px-3 py-1 rounded-full">
          OPS Leader
        </span>
      </div>

      {loading && (
        <div className="bg-gray-900 border border-gray-800 rounded-xl p-6 animate-pulse">
          <div className="flex items-start justify-between mb-4">
            <div>
              <div className="h-5 bg-gray-800 rounded w-40 mb-2" />
              <div className="h-3 bg-gray-800 rounded w-28" />
            </div>
            <div className="h-10 bg-gray-800 rounded w-20" />
          </div>
          <div className="h-4 bg-gray-800 rounded w-full mb-2" />
          <div className="h-4 bg-gray-800 rounded w-4/5" />
        </div>
      )}

      {!loading && !spotlight && null}

      {!loading && spotlight && (
        <div
          className="bg-gray-900 border border-gray-800 rounded-xl p-6 cursor-pointer hover:border-gray-700 transition-colors"
          onClick={() => navigate(`/player/${spotlight.player.id}`)}
        >
          <div className="flex items-start justify-between gap-4 mb-4">
            <div>
              <p className="text-white font-bold text-lg leading-tight">
                {spotlight.player.name}
              </p>
              <p className="text-gray-400 text-sm mt-0.5">
                {spotlight.player.team} · {spotlight.player.position}
              </p>
            </div>
            <div className="text-right shrink-0">
              <p className="text-3xl font-bold text-blue-400">{spotlight.headlineStat.value}</p>
              <p className="text-xs text-gray-500 mt-0.5">
                {spotlight.headlineStat.label} · Rank #{spotlight.headlineStat.rank}
              </p>
            </div>
          </div>

          <p className="text-sm text-gray-300 leading-relaxed">{spotlight.blurb}</p>

          <p className="text-xs text-gray-600 mt-4">Click to view full profile →</p>
        </div>
      )}
    </div>
  )
}

export default StatSpotlight
