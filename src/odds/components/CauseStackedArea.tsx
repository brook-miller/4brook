import { useEffect, useId, useMemo, useState } from 'react'
import type { CauseId } from '../model/types.ts'
import type { CauseBreakdown } from '../model/engine.ts'
import { formatPercent } from '../utils/format.ts'

interface CauseStackedAreaProps {
  causeList: { id: CauseId; label: string }[]
  colors: Record<CauseId, string>
  breakdown: CauseBreakdown // you, only - no A/B toggle (round 3)
  maxDisplayAge: number
}

const SURFACE = '#1a1a19'
const GRIDLINE = '#2c2c2a'

// Only "other" (the residual bucket) is gray - every real cause gets a real
// hue, even the 2 that have to reuse one (see App.tsx's CAUSE_COLORS comment).
function causeOpacity(causeId: CauseId): number {
  return causeId === 'other' ? 0.32 : 0.88
}
const AXIS = '#383835'
const TEXT_SECONDARY = '#c3c2b7'

// A fixed viewBox scaled to a narrow mobile width makes SVG text (sized in
// user-space units, same coordinate system as everything else) render at a
// fraction of its nominal size - a fontSize of 9-10 was landing at ~5-6
// physical px on a 375px phone. Fix: pick a viewBox sized close to the actual
// container width per breakpoint, via a matchMedia listener, so user-space
// units stay close to 1:1 with real pixels instead of being scaled down by
// ~0.5x. Also simply taller on mobile (less cramped, was "short").
function useIsNarrowViewport(breakpointPx = 640): boolean {
  const [narrow, setNarrow] = useState(() => (typeof window === 'undefined' ? false : window.innerWidth < breakpointPx))
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mql = window.matchMedia(`(max-width: ${breakpointPx - 1}px)`)
    const onChange = () => setNarrow(mql.matches)
    onChange()
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [breakpointPx])
  return narrow
}

export function CauseStackedArea({ causeList, colors, breakdown, maxDisplayAge }: CauseStackedAreaProps) {
  const titleId = useId()
  const [activeAge, setActiveAge] = useState<number | null>(null)
  const isNarrow = useIsNarrowViewport()

  const W = isNarrow ? 340 : 680
  const H = isNarrow ? 300 : 320
  const MARGIN = isNarrow ? { top: 12, right: 12, bottom: 34, left: 30 } : { top: 12, right: 16, bottom: 32, left: 36 }
  const PLOT_W = W - MARGIN.left - MARGIN.right
  const PLOT_H = H - MARGIN.top - MARGIN.bottom
  const axisFontSize = isNarrow ? 11 : 9
  const tickFontSize = isNarrow ? 11 : 10

  const byAge = useMemo(() => breakdown.byAge.filter((p) => p.age <= maxDisplayAge), [breakdown, maxDisplayAge])
  const minAge = byAge[0]?.age ?? 0

  const layers = useMemo(() => {
    // Cumulative [lower, upper] share per cause per age, in causeList's fixed order (the CVD-safe adjacency order).
    return causeList.map((cause, i) => {
      const points = byAge.map((p) => {
        const lower = causeList.slice(0, i).reduce((sum, c) => sum + (p.shares[c.id] ?? 0), 0)
        const upper = lower + (p.shares[cause.id] ?? 0)
        return { age: p.age, lower, upper }
      })
      return { cause, points }
    })
  }, [causeList, byAge])

  function xOf(age: number) {
    return MARGIN.left + ((age - minAge) / (maxDisplayAge - minAge)) * PLOT_W
  }
  function yOf(v: number) {
    return MARGIN.top + (1 - v) * PLOT_H
  }

  function ageFromClientX(clientX: number, svg: SVGSVGElement): number {
    const rect = svg.getBoundingClientRect()
    const fracX = (clientX - rect.left) / rect.width
    const svgX = fracX * W
    const t = (svgX - MARGIN.left) / PLOT_W
    return Math.max(minAge, Math.min(maxDisplayAge, Math.round(minAge + t * (maxDisplayAge - minAge))))
  }

  const activeRow = activeAge !== null ? byAge[Math.max(0, Math.min(byAge.length - 1, activeAge - minAge))] : null

  const yTicks = [0, 0.25, 0.5, 0.75, 1]
  const xTicks = useMemo(() => {
    const ticks: number[] = []
    const start = Math.ceil(minAge / 10) * 10
    for (let a = start; a <= maxDisplayAge; a += 10) ticks.push(a)
    if (ticks[0] !== minAge) ticks.unshift(minAge)
    return ticks
  }, [minAge, maxDisplayAge])

  return (
    <div className="rounded-xl border border-gray-800 p-4 md:p-5" style={{ background: SURFACE }}>
      <div className="mb-3">
        <h3 className="text-sm font-semibold text-white">Cause of death mix by age</h3>
        <p className="text-xs mt-0.5" style={{ color: TEXT_SECONDARY }}>
          Share of that age&apos;s deaths attributable to each cause, for you.
        </p>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-labelledby={titleId}
        className="w-full h-auto"
        tabIndex={0}
        onPointerMove={(e) => setActiveAge(ageFromClientX(e.clientX, e.currentTarget))}
        onPointerLeave={() => setActiveAge(null)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault()
            const base = activeAge ?? minAge
            setActiveAge(Math.max(minAge, Math.min(maxDisplayAge, base + (e.key === 'ArrowRight' ? 1 : -1))))
          }
        }}
        onBlur={() => setActiveAge(null)}
      >
        <title id={titleId}>Cause of death share by age for you</title>

        {yTicks.map((t) => (
          <line key={t} x1={MARGIN.left} x2={W - MARGIN.right} y1={yOf(t)} y2={yOf(t)} stroke={GRIDLINE} strokeWidth={1} />
        ))}

        {layers.map(({ cause, points }) => {
          const top = points.map((p) => `${xOf(p.age).toFixed(2)},${yOf(p.upper).toFixed(2)}`).join(' L')
          const bottom = [...points]
            .reverse()
            .map((p) => `${xOf(p.age).toFixed(2)},${yOf(p.lower).toFixed(2)}`)
            .join(' L')
          return (
            <path key={cause.id} d={`M${top} L${bottom} Z`} fill={colors[cause.id]} opacity={causeOpacity(cause.id)} stroke={SURFACE} strokeWidth={1} />
          )
        })}

        <line x1={MARGIN.left} x2={W - MARGIN.right} y1={H - MARGIN.bottom} y2={H - MARGIN.bottom} stroke={AXIS} strokeWidth={1} />
        {yTicks.map((t) => (
          <text key={t} x={MARGIN.left - 6} y={yOf(t) + 3} fontSize={axisFontSize} textAnchor="end" fill={TEXT_SECONDARY}>
            {Math.round(t * 100)}%
          </text>
        ))}
        {xTicks.map((age) => (
          <text key={age} x={xOf(age)} y={H - MARGIN.bottom + 16} fontSize={tickFontSize} textAnchor="middle" fill={TEXT_SECONDARY}>
            {age}
          </text>
        ))}

        {/* Direct band labels at the right edge (age = maxDisplayAge), where
            bands are widest/most stable - the fallback for causes that had to
            reuse a hue (see App.tsx): only rendered when the band is tall
            enough to hold the text without clipping, per the "never place a
            label that doesn't fit" rule. */}
        {layers.map(({ cause, points }) => {
          const last = points[points.length - 1]
          if (!last) return null
          const bandPx = (last.upper - last.lower) * PLOT_H
          const minLabelPx = isNarrow ? 16 : 13
          if (bandPx < minLabelPx) return null
          const midY = yOf((last.lower + last.upper) / 2)
          return (
            <text
              key={`label-${cause.id}`}
              x={W - MARGIN.right - 4}
              y={midY + 3}
              fontSize={isNarrow ? 10 : 9}
              textAnchor="end"
              fill="#ffffff"
              fontWeight={600}
              stroke={SURFACE}
              strokeWidth={3}
              strokeLinejoin="round"
              paintOrder="stroke"
            >
              {cause.label}
            </text>
          )
        })}

        {activeAge !== null && <line x1={xOf(activeAge)} x2={xOf(activeAge)} y1={MARGIN.top} y2={H - MARGIN.bottom} stroke="#ffffff" strokeOpacity={0.5} strokeWidth={1} />}
      </svg>

      {/* Legend - a stacked area with 9 layers needs it; hover/focus tooltip gives exact values without relying on color alone */}
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs" style={{ color: TEXT_SECONDARY }}>
        {causeList.map((c) => (
          <span key={c.id} className="flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: colors[c.id], opacity: Math.max(0.55, causeOpacity(c.id)) }} />
            {c.label}
          </span>
        ))}
      </div>

      <div className="mt-2 min-h-[3.5rem]" aria-live="polite">
        {activeRow ? (
          <div className="text-xs grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1">
            <span className="col-span-2 sm:col-span-3 text-white font-semibold text-sm mb-1">Age {activeRow.age}</span>
            {causeList
              .map((c) => ({ ...c, share: activeRow.shares[c.id] ?? 0 }))
              .sort((x, y) => y.share - x.share)
              .map((c) => (
                <span key={c.id} style={{ color: colors[c.id] }}>
                  {c.label}: {formatPercent(c.share)}
                </span>
              ))}
          </div>
        ) : (
          <p className="text-xs" style={{ color: TEXT_SECONDARY }}>
            Hover, tap, or focus the chart to see the exact cause mix at any age.
          </p>
        )}
      </div>
    </div>
  )
}
