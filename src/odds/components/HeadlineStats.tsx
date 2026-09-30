import { formatPercent } from '../utils/format.ts'

export interface HeadlineColumn {
  label: string // "You", or the lever's phrase for a change column
  color: string
  currentAge: number
  probReaching: Record<number, number>
  medianRemainingYears: number | null
  riskAgeYears?: number // only meaningful for "You" - omitted for change columns
}

interface HeadlineStatsProps {
  horizons: number[]
  columns: HeadlineColumn[] // 1-3 columns: You, [+ change #1], [+ change #2]
}

export function HeadlineStats({ horizons, columns }: HeadlineStatsProps) {
  const hasRiskAge = columns.some((c) => c.riskAgeYears != null)

  const rows: { label: string; values: (string | null)[] }[] = [
    ...horizons.map((h) => ({
      label: `Chance of reaching ${h}`,
      values: columns.map((c) => formatPercent(c.probReaching[h] ?? 0)),
    })),
    {
      label: 'Median age at death',
      values: columns.map((c) => (c.medianRemainingYears != null ? Math.round(c.currentAge + c.medianRemainingYears).toString() : '—')),
    },
    ...(hasRiskAge
      ? [
          {
            label: 'Risk age (a typical person this age has your hazard)',
            values: columns.map((c) => (c.riskAgeYears != null ? Math.round(c.riskAgeYears).toString() : null)),
          },
        ]
      : []),
  ]

  // A stacked label-then-values layout, not a table: a 4-column table with real
  // labels doesn't fit 375px without horizontal scroll, which hides columns
  // with no obvious affordance to reveal them. This reads at any width.
  return (
    <div className="rounded-xl border border-gray-800 p-4 md:p-5" style={{ background: '#1a1a19' }}>
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <h3 className="text-sm font-semibold text-white">Headline numbers</h3>
        <div className="flex gap-3 text-xs flex-wrap">
          {columns.map((c) => (
            <span key={c.label} className="flex items-center gap-1.5" style={{ color: c.color }}>
              <span aria-hidden="true" className="w-2 h-2 rounded-full" style={{ background: c.color }} />
              {c.label}
            </span>
          ))}
        </div>
      </div>
      <div className="divide-y divide-gray-800/70">
        {rows.map((row) => (
          <div key={row.label} className="py-2.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <span className="text-sm text-gray-300">{row.label}</span>
            <span className="flex items-baseline gap-4 text-base font-semibold tabular-nums shrink-0">
              {row.values.map((v, i) =>
                v == null ? null : (
                  <span key={i} style={{ color: columns[i].color }}>
                    {v}
                  </span>
                ),
              )}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
