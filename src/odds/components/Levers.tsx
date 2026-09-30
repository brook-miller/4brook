import type { LeverResult } from '../model/engine.ts'
import { formatYears } from '../utils/format.ts'

interface LeversProps {
  levers: LeverResult[]
  change1Id: string | null // always the top ranked lever - fixed, not clickable
  change2Id: string | null // whichever lever is currently plotted as Change #2 (default or user-picked)
  change2IsDefault: boolean
  change1Color: string
  change2Color: string
  onSelectChange2: (leverId: string) => void
  onResetChange2: () => void
}

const NEUTRAL_BAR = '#52514e'

export function Levers({ levers, change1Id, change2Id, change2IsDefault, change1Color, change2Color, onSelectChange2, onResetChange2 }: LeversProps) {
  const maxYears = Math.max(0.001, ...levers.map((l) => l.yearsGained))

  return (
    <div className="rounded-xl border border-gray-800 p-4 md:p-5" style={{ background: '#1a1a19' }}>
      <div className="flex items-start justify-between gap-3 mb-1">
        <h3 className="text-sm font-semibold text-white">What moves your odds</h3>
        {!change2IsDefault && (
          <button type="button" onClick={onResetChange2} className="text-xs font-medium text-gray-400 hover:text-white transition-colors shrink-0">
            Reset to default
          </button>
        )}
      </div>
      <p className="text-xs text-gray-400 mb-3">
        Ranked by years of life expectancy gained. Change #1 is your top ranked move; click another to swap it in as Change #2 on the chart. Circumstances
        (things you don&apos;t choose day to day, like education or income) are ranked too, but marked apart from habits you can act on.
      </p>

      {levers.length === 0 ? (
        <p className="text-sm text-gray-500">Nothing we model would move your odds by more than a few months from here.</p>
      ) : (
        <ul className="space-y-2.5">
          {levers.map((lever) => {
            const isChange1 = lever.id === change1Id
            const isChange2 = !isChange1 && lever.id === change2Id
            const pct = Math.max(4, (lever.yearsGained / maxYears) * 100)
            const barColor = isChange1 ? change1Color : isChange2 ? change2Color : NEUTRAL_BAR
            return (
              <li key={lever.id}>
                <button
                  type="button"
                  disabled={isChange1}
                  onClick={() => onSelectChange2(lever.id)}
                  aria-pressed={isChange2}
                  className={`w-full text-left rounded-lg border px-3 py-2 transition-colors ${
                    isChange1 || isChange2 ? 'border-gray-500 bg-gray-800/60' : 'border-gray-800 hover:border-gray-700'
                  } ${isChange1 ? 'cursor-default' : ''}`}
                >
                  <div className="flex items-baseline justify-between gap-2 mb-1.5">
                    <span className="text-sm text-gray-200">
                      <span className="inline-flex flex-wrap items-center gap-1.5 mr-1">
                        {isChange1 && (
                          <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded" style={{ background: change1Color, color: '#0b0b0b' }}>
                            Change #1
                          </span>
                        )}
                        {isChange2 && (
                          <span className="text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded" style={{ background: change2Color, color: '#0b0b0b' }}>
                            Change #2
                          </span>
                        )}
                        {!lever.actionable && <span className="text-[10px] font-medium uppercase tracking-wide px-1.5 py-0.5 rounded border border-gray-600 text-gray-400">Circumstance</span>}
                      </span>
                      {lever.factorLabel}: {lever.currentLevelLabel} &rarr; <span className="text-white font-medium">{lever.targetLevelLabel}</span>
                    </span>
                    <span className="text-sm font-semibold tabular-nums shrink-0" style={{ color: barColor }}>
                      {formatYears(lever.yearsGained)}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-gray-800 overflow-hidden">
                    <div className="h-full rounded-full" style={{ width: `${pct}%`, background: barColor }} />
                  </div>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
