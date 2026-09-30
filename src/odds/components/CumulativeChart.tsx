import { useId, useMemo, useState, type ReactNode } from 'react'
import type { SurvivalBandPoint, SurvivalPoint } from '../model/engine.ts'
import { formatPercent } from '../utils/format.ts'

export type ChartMode = 'survival' | 'death'

export interface ChangeSeries {
  label: string // lever phrase, e.g. "Quit smoking"
  color: string
  curve: SurvivalPoint[]
  yearsGained: number
}

interface CumulativeChartProps {
  id?: string
  mode: ChartMode
  onModeChange: (mode: ChartMode) => void
  currentAge: number
  maxDisplayAge: number
  you: SurvivalBandPoint[] // solid, with uncertainty band
  change1: ChangeSeries | null
  change2: ChangeSeries | null
  average: SurvivalPoint[]
  averageLabel: string
  referenceAge: number
  /** Optional extra control(s) rendered in the card header, to the left of the mode toggle (the Copy link button). */
  actions?: ReactNode
}

const YOU_COLOR = '#3987e5' // slot 1 - blue, the one persistent identity on the page
const MUTED = '#898781' // muted/axis role - the average reference
const GRIDLINE = '#2c2c2a'
const AXIS = '#383835'
const SURFACE = '#1a1a19'
const TEXT_SECONDARY = '#c3c2b7'

const W = 680
const H = 380
const MARGIN = { top: 16, right: 16, bottom: 32, left: 44 }
const PLOT_W = W - MARGIN.left - MARGIN.right
const PLOT_H = H - MARGIN.top - MARGIN.bottom

function displayValue(survival: number, mode: ChartMode): number {
  return mode === 'survival' ? survival : 1 - survival
}

function xOf(age: number, minAge: number, maxAge: number): number {
  return MARGIN.left + ((age - minAge) / (maxAge - minAge)) * PLOT_W
}
function yOf(value: number): number {
  return MARGIN.top + (1 - value) * PLOT_H
}

function clip(points: SurvivalPoint[], maxAge: number): SurvivalPoint[] {
  return points.filter((p) => p.age <= maxAge)
}

function pathFor(points: SurvivalPoint[], mode: ChartMode, minAge: number, maxAge: number): string {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p.age, minAge, maxAge).toFixed(2)},${yOf(displayValue(p.survival, mode)).toFixed(2)}`).join(' ')
}

function bandArea(points: SurvivalBandPoint[], mode: ChartMode, minAge: number, maxAge: number): string {
  const high = points.map((p) => (mode === 'survival' ? p.survivalHigh : 1 - p.survivalLow))
  const low = points.map((p) => (mode === 'survival' ? p.survivalLow : 1 - p.survivalHigh))
  const fwd = points.map((p, i) => `${xOf(p.age, minAge, maxAge).toFixed(2)},${yOf(high[i]).toFixed(2)}`).join(' L')
  const back = [...points]
    .map((p, i) => ({ p, v: low[i] }))
    .reverse()
    .map(({ p, v }) => `${xOf(p.age, minAge, maxAge).toFixed(2)},${yOf(v).toFixed(2)}`)
    .join(' L')
  return `M${fwd} L${back} Z`
}

function pointAtAge(points: SurvivalPoint[], age: number): SurvivalPoint | null {
  if (points.length === 0) return null
  const idx = Math.round(age) - points[0].age
  if (idx < 0 || idx >= points.length) return null
  return points[idx]
}

// Lever phrases are imperatives ("Quit smoking", "Cut back to light drinking"), so the
// subtitle lists them rather than conjugating them into a sentence subject.
function lowerFirst(s: string): string {
  return s.length > 0 ? s[0].toLowerCase() + s.slice(1) : s
}

export function CumulativeChart({ id, mode, onModeChange, currentAge, maxDisplayAge, you, change1, change2, average, averageLabel, referenceAge, actions }: CumulativeChartProps) {
  const titleId = useId()
  const [activeAge, setActiveAge] = useState<number | null>(null)

  const youClipped = useMemo(() => clip(you, maxDisplayAge) as SurvivalBandPoint[], [you, maxDisplayAge])
  const avgClipped = useMemo(() => clip(average, maxDisplayAge), [average, maxDisplayAge])
  const change1Clipped = useMemo(() => (change1 ? clip(change1.curve, maxDisplayAge) : null), [change1, maxDisplayAge])
  const change2Clipped = useMemo(() => (change2 ? clip(change2.curve, maxDisplayAge) : null), [change2, maxDisplayAge])

  const youPath = useMemo(() => pathFor(youClipped, mode, currentAge, maxDisplayAge), [youClipped, mode, currentAge, maxDisplayAge])
  const avgPath = useMemo(() => pathFor(avgClipped, mode, currentAge, maxDisplayAge), [avgClipped, mode, currentAge, maxDisplayAge])
  const change1Path = useMemo(() => (change1Clipped ? pathFor(change1Clipped, mode, currentAge, maxDisplayAge) : null), [change1Clipped, mode, currentAge, maxDisplayAge])
  const change2Path = useMemo(() => (change2Clipped ? pathFor(change2Clipped, mode, currentAge, maxDisplayAge) : null), [change2Clipped, mode, currentAge, maxDisplayAge])
  const youBandPath = useMemo(() => bandArea(youClipped, mode, currentAge, maxDisplayAge), [youClipped, mode, currentAge, maxDisplayAge])

  const xTicks = useMemo(() => {
    const ticks: number[] = []
    const start = Math.ceil(currentAge / 10) * 10
    for (let age = start; age <= maxDisplayAge; age += 10) ticks.push(age)
    if (ticks[0] !== currentAge) ticks.unshift(currentAge)
    return ticks
  }, [currentAge, maxDisplayAge])

  const yTicks = [0, 0.25, 0.5, 0.75, 1]

  const refX = xOf(Math.min(referenceAge, maxDisplayAge), currentAge, maxDisplayAge)
  const showReferenceLine = referenceAge > currentAge && referenceAge <= maxDisplayAge

  function ageFromClientX(clientX: number, svg: SVGSVGElement): number {
    const rect = svg.getBoundingClientRect()
    const fracX = (clientX - rect.left) / rect.width
    const svgX = fracX * W
    const t = (svgX - MARGIN.left) / PLOT_W
    return Math.round(currentAge + t * (maxDisplayAge - currentAge))
  }

  const youPoint = activeAge !== null ? pointAtAge(youClipped, activeAge) : null
  const change1Point = activeAge !== null && change1Clipped ? pointAtAge(change1Clipped, activeAge) : null
  const change2Point = activeAge !== null && change2Clipped ? pointAtAge(change2Clipped, activeAge) : null
  const avgPoint = activeAge !== null ? pointAtAge(avgClipped, activeAge) : null

  const changes = [change1, change2].filter((c): c is ChangeSeries => !!c)
  const subtitle =
    changes.length > 0
      ? `Your top ${changes.length === 1 ? 'change' : 'changes'}: ` +
        changes.map((c) => `${lowerFirst(c.label)} (+${c.yearsGained.toFixed(1)} years)`).join(' and ') +
        '.'
      :`Nothing we model would move your odds much - here's how you compare to ${averageLabel.toLowerCase()}.`

  return (
    <div id={id} className="rounded-xl border border-gray-800 p-4 md:p-5" style={{ background: SURFACE }}>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-white">{mode === 'survival' ? 'Chance of still being alive' : 'Cumulative chance of having died'}</h3>
          <p className="text-xs mt-0.5" style={{ color: TEXT_SECONDARY }}>
            {subtitle}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {actions}
          {/* Single icon toggle, not a 2-button segmented control - the icon itself
              (a descending vs. ascending curve glyph) shows which mode is
              current, and the label/title state what clicking will switch TO,
              so the control is self-explanatory without needing both buttons
              visible at once. */}
          <button
            type="button"
            onClick={() => onModeChange(mode === 'survival' ? 'death' : 'survival')}
            aria-pressed={mode === 'death'}
            aria-label={mode === 'survival' ? 'Switch to cumulative chance of having died' : 'Switch to chance of still being alive'}
            title={mode === 'survival' ? 'Switch to cumulative chance of having died' : 'Switch to chance of still being alive'}
            className="shrink-0 inline-flex items-center justify-center w-8 h-8 rounded-md border border-gray-700 text-gray-400 hover:text-gray-200 hover:border-gray-500 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3987e5]"
          >
            <svg aria-hidden="true" viewBox="0 0 20 20" className="w-4 h-4" fill="none">
              {mode === 'survival' ? (
                // Descending curve - "still alive" falls off with age, the current mode.
                <path d="M3 5C7 5 8.5 8.5 10 10C11.5 11.5 13 15 17 15" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              ) : (
                // Ascending curve - cumulative "died by" rises with age, the current mode.
                <path d="M3 15C7 15 8.5 11.5 10 10C11.5 8.5 13 5 17 5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              )}
            </svg>
          </button>
        </div>
      </div>

      {/* Legend - always present for 2+ series */}
      <div className="flex flex-wrap gap-4 mb-2 text-xs" style={{ color: TEXT_SECONDARY }}>
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-4 h-0.5 rounded-full" style={{ background: YOU_COLOR }} /> You
        </span>
        {change1 && (
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-4 h-0 border-t-2 border-dashed" style={{ borderColor: change1.color }} />
            You + {change1.label}
          </span>
        )}
        {change2 && (
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-4 h-0 border-t-2 border-dashed" style={{ borderColor: change2.color }} />
            You + {change2.label}
          </span>
        )}
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-4 h-0.5 rounded-full" style={{ background: MUTED }} /> {averageLabel}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-labelledby={titleId}
        className="w-full h-auto touch-none"
        tabIndex={0}
        onPointerMove={(e) => setActiveAge(ageFromClientX(e.clientX, e.currentTarget))}
        onPointerLeave={() => setActiveAge(null)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault()
            const step = e.shiftKey ? 5 : 1
            const base = activeAge ?? currentAge
            const next = base + (e.key === 'ArrowRight' ? step : -step)
            setActiveAge(Math.max(currentAge, Math.min(maxDisplayAge, next)))
          }
        }}
        onBlur={() => setActiveAge(null)}
      >
        <title id={titleId}>{mode === 'survival' ? 'Your chance of still being alive, by age, with your top changes' : 'Your cumulative chance of having died, by age, with your top changes'}</title>

        {yTicks.map((t) => (
          <line key={t} x1={MARGIN.left} x2={W - MARGIN.right} y1={yOf(t)} y2={yOf(t)} stroke={GRIDLINE} strokeWidth={1} />
        ))}

        <path d={youBandPath} fill={YOU_COLOR} opacity={0.12} />

        {showReferenceLine && (
          <g>
            <line x1={refX} x2={refX} y1={MARGIN.top} y2={H - MARGIN.bottom} stroke={MUTED} strokeWidth={1} strokeDasharray="3 3" />
            <text x={refX + 4} y={MARGIN.top + 10} fontSize={10} fill={TEXT_SECONDARY}>
              avg. life expectancy
            </text>
          </g>
        )}

        <path d={avgPath} fill="none" stroke={MUTED} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {change2Path && <path d={change2Path} fill="none" stroke={change2?.color} strokeWidth={2} strokeDasharray="5 4" strokeLinecap="round" opacity={0.9} />}
        {change1Path && <path d={change1Path} fill="none" stroke={change1?.color} strokeWidth={2} strokeDasharray="5 4" strokeLinecap="round" opacity={0.9} />}
        <path d={youPath} fill="none" stroke={YOU_COLOR} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />

        <line x1={MARGIN.left} x2={W - MARGIN.right} y1={H - MARGIN.bottom} y2={H - MARGIN.bottom} stroke={AXIS} strokeWidth={1} />
        {yTicks.map((t) => (
          <text key={t} x={MARGIN.left - 8} y={yOf(t) + 3} fontSize={10} textAnchor="end" fill={TEXT_SECONDARY}>
            {Math.round(t * 100)}%
          </text>
        ))}
        {xTicks.map((age) => (
          <text key={age} x={xOf(age, currentAge, maxDisplayAge)} y={H - MARGIN.bottom + 16} fontSize={10} textAnchor="middle" fill={TEXT_SECONDARY}>
            {age}
          </text>
        ))}

        {activeAge !== null && (
          <g>
            <line x1={xOf(activeAge, currentAge, maxDisplayAge)} x2={xOf(activeAge, currentAge, maxDisplayAge)} y1={MARGIN.top} y2={H - MARGIN.bottom} stroke={TEXT_SECONDARY} strokeWidth={1} />
            {youPoint && <circle cx={xOf(youPoint.age, currentAge, maxDisplayAge)} cy={yOf(displayValue(youPoint.survival, mode))} r={4} fill={YOU_COLOR} stroke={SURFACE} strokeWidth={2} />}
            {change1Point && change1 && (
              <circle cx={xOf(change1Point.age, currentAge, maxDisplayAge)} cy={yOf(displayValue(change1Point.survival, mode))} r={4} fill={change1.color} stroke={SURFACE} strokeWidth={2} />
            )}
            {change2Point && change2 && (
              <circle cx={xOf(change2Point.age, currentAge, maxDisplayAge)} cy={yOf(displayValue(change2Point.survival, mode))} r={4} fill={change2.color} stroke={SURFACE} strokeWidth={2} />
            )}
            {avgPoint && <circle cx={xOf(avgPoint.age, currentAge, maxDisplayAge)} cy={yOf(displayValue(avgPoint.survival, mode))} r={4} fill={MUTED} stroke={SURFACE} strokeWidth={2} />}
          </g>
        )}
      </svg>

      {/* tooltip readout - enhances, never gates: headline stats below repeat the key numbers without needing to hover */}
      <div className="mt-2 min-h-[2.75rem] flex items-center" aria-live="polite">
        {activeAge !== null && youPoint ? (
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
            <span className="text-white font-semibold tabular-nums">Age {activeAge}</span>
            <span style={{ color: YOU_COLOR }}>You: {formatPercent(displayValue(youPoint.survival, mode))}</span>
            {change1Point && change1 && (
              <span style={{ color: change1.color }}>
                + {change1.label}: {formatPercent(displayValue(change1Point.survival, mode))}
              </span>
            )}
            {change2Point && change2 && (
              <span style={{ color: change2.color }}>
                + {change2.label}: {formatPercent(displayValue(change2Point.survival, mode))}
              </span>
            )}
            {avgPoint && (
              <span style={{ color: MUTED }}>
                {averageLabel}: {formatPercent(displayValue(avgPoint.survival, mode))}
              </span>
            )}
          </div>
        ) : (
          <p className="text-xs" style={{ color: TEXT_SECONDARY }}>
            Hover, tap, or focus the chart and use arrow keys to read exact values at any age.
          </p>
        )}
      </div>
    </div>
  )
}
