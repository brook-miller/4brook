import type { CauseId } from '../model/types.ts'
import { formatPercent } from '../utils/format.ts'

interface CauseCompareBarsProps {
  id?: string
  causeList: { id: CauseId; label: string }[]
  youLifetime: Record<CauseId, number>
  averageLifetime: Record<CauseId, number>
  youColor: string
  averageColor: string
}

function Bar({ value, max, color }: { value: number; max: number; color: string }) {
  const pct = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0
  return (
    <div className="flex-1 h-3.5 rounded-full bg-gray-800/70 overflow-hidden">
      <div className="h-full rounded-full" style={{ width: `${(pct * 100).toFixed(1)}%`, background: color }} />
    </div>
  )
}

export function CauseCompareBars({ id, causeList, youLifetime, averageLifetime, youColor, averageColor }: CauseCompareBarsProps) {
  const rows = causeList
    .map((c) => ({ id: c.id, label: c.label, you: youLifetime[c.id] ?? 0, average: averageLifetime[c.id] ?? 0 }))
    .sort((x, y) => {
      // "Other" always sorts last, however large it is - it's a residual
      // bucket, not a cause a reader should treat as diagnostically meaningful.
      if (x.id === 'other') return 1
      if (y.id === 'other') return -1
      return Math.max(y.you, y.average) - Math.max(x.you, x.average)
    })
  const maxValue = Math.max(0.001, ...rows.map((r) => Math.max(r.you, r.average)))

  return (
    <div id={id} className="rounded-xl border border-gray-800 p-4 md:p-5" style={{ background: '#1a1a19' }}>
      <h3 className="text-sm font-semibold text-white mb-1">
        How <span style={{ color: youColor }}>you</span> tend to die, vs <span style={{ color: averageColor }}>the average person your age</span>
      </h3>
      <p className="text-xs text-gray-400 mb-4">Lifetime chance of dying of each cause, from today - not a snapshot of one year.</p>

      <div className="space-y-3">
        {rows.map((row) => (
          <div key={row.id}>
            <p className="text-sm text-gray-200 mb-1">
              {row.label}: <span style={{ color: youColor }}>{formatPercent(row.you)}</span>
              <span className="text-gray-500"> vs </span>
              <span style={{ color: averageColor }}>{formatPercent(row.average)}</span>
            </p>
            <div className="flex items-center gap-2">
              <Bar value={row.you} max={maxValue} color={youColor} />
            </div>
            <div className="flex items-center gap-2 mt-1">
              <Bar value={row.average} max={maxValue} color={averageColor} />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
