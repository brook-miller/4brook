// Shared profile -> results computation, extracted from the original App.tsx
// (round 3) so /odds/ and every /odds{1..4}/ variant compute the exact same
// numbers off the exact same `Profile`. A variant owns only its layout/inputs;
// this hook owns curves, lever ranking/selection, headline stats, icon-array
// counts, and cause breakdowns. Usage:
//
//   const { profile, horizonAge, setSex, setAge, setFactorLevel, setAdditiveLevel, setHorizonAge } = useProfileState(model)
//   const results = useOddsResults(profile, horizonAge)
//
// `horizonAge` is passed separately (not read off `profile`) because it's
// UI-only state (the icon-array age slider) that useProfileState also owns -
// results.clampedHorizonAge/minHorizon/maxHorizon are derived from it plus
// `model.maxAge`/`profile.age`, and results.onHorizonChange is NOT provided
// here (pass useProfileState's own `setHorizonAge` wherever a horizon
// control - e.g. `IconArraySection` - needs an onChange).

import { useMemo, useState } from 'react'
import { model } from '../data/index.ts'
import type { CauseId } from '../model/types.ts'
import type { HeadlineColumn } from '../components/HeadlineStats.tsx'
import type { ChangeSeries } from '../components/CumulativeChart.tsx'
import type { LeverResult, Profile, SurvivalPoint } from '../model/engine.ts'
import {
  averageCauseBreakdown,
  baselineSurvivalCurve,
  causeBreakdown,
  computeHeadlineStats,
  iconArrayCounts,
  leverAnalysis,
  meanRemainingLifetime,
  medianRemainingLifetime,
  pickDefaultLevers,
  probabilityReaching,
  survivalCurveForLever,
  survivalCurveWithBand,
} from '../model/engine.ts'

// Categorical palette, dark-step values, fixed order (see dataviz skill palette.md,
// slots 1-3: blue/orange/aqua - re-validated 2026-09-24 for this round's 3-series
// all-pairs use with `validate_palette.js "#3987e5,#d95926,#199e70" --mode dark
// --surface "#1a1a19" --pairs all` -> ALL CHECKS PASS, worst CVD 9.4, worst
// normal-vision 20.9). "You" is the one persistent identity on the page - slot 1
// blue - matched inside CumulativeChart.tsx's own YOU_COLOR constant. Average is
// a neutral reference line, not a categorical series, so it stays the palette's
// muted gray rather than taking a hue slot.
export const YOU_COLOR = '#3987e5' // slot 1 - blue
export const CHANGE1_COLOR = '#d95926' // slot 2 - orange
export const CHANGE2_COLOR = '#199e70' // slot 3 - aqua
export const AVERAGE_COLOR = '#898781' // muted/axis role, matches CumulativeChart's MUTED

// Causes get the remaining 6 hues (aqua/yellow/magenta/green/violet/red) -
// blue/orange are off-limits (reserved for You/Change 1 on the main chart, a
// different chart, but kept off-limits page-wide for a consistent identity).
// The documented palette has exactly 8 hues total, so 8 real causes minus 2
// reserved leaves only 6: 8 distinct, all-pairs-safe hues is not achievable
// from this system (confirmed with the validator - even the 6 remaining fail
// an all-pairs check; only *adjacent* pairs can be made safe, which is the
// right check for a stacked chart's touching segments). Two causes (diabetes,
// unintentional injury) therefore reuse an existing hue rather than going gray
// - "only 'other' should be gray" - placed so the reuse is never adjacent to
// its twin in the stack (validated below), and mitigated with direct
// on-chart labels for wide-enough bands (CauseStackedArea) plus the
// legend/tooltip, since color alone can't fully disambiguate a repeated hue.
export const CAUSE_COLORS: Record<CauseId, string> = {
  heart: '#199e70', // aqua
  cancer: '#c98500', // yellow
  respiratory: '#d55181', // magenta
  stroke: '#008300', // green
  alzheimers: '#9085e9', // violet
  suicide_homicide: '#e66767', // red
  unintentional_injury: '#c98500', // reuses cancer's yellow - peaks young, cancer peaks old/mid, rarely both prominent together
  diabetes: '#9085e9', // reuses alzheimers' violet - both are smaller, older-age-skewed causes
  other: '#898781', // the only gray
}

// Fixed stacking order for the cause-mix chart, chosen so every adjacent pair
// is one of the 5 CVD-safe edges from the palette's own validated order
// (aqua-yellow-magenta-green-violet-red), including the 2 repeated-hue causes
// - each sits next to a hue it's already safe with, never next to its twin.
// Re-verified 2026-09-24: `node validate_palette.js
// "#c98500,#199e70,#c98500,#d55181,#008300,#9085e9,#e66767,#9085e9" --mode dark
// --surface "#1a1a19"` -> ALL CHECKS PASS (worst adjacent CVD 8.4, normal-vision
// 19.3). Applied regardless of the order the model data lists causes in.
export const CANONICAL_CAUSE_ORDER: CauseId[] = ['unintentional_injury', 'heart', 'cancer', 'respiratory', 'stroke', 'alzheimers', 'suicide_homicide', 'diabetes', 'other']

export const MAX_DISPLAY_AGE = 100
export const HORIZONS = [65, 75, 85, 95]

/** One-line profile summary, e.g. "F 42 · Current smoker · High school or GED · Under $60k" - generic over whatever the model's factors are, truncated by the caller's own CSS rather than hand-shortened here. */
export function summarizeProfile(profile: { sex: string; age: number; factors: Record<string, string> }): string {
  const sexLetter = profile.sex === 'male' ? 'M' : 'F'
  const parts = [`${sexLetter} ${profile.age}`]
  for (const factor of model.factors) {
    const levelId = profile.factors[factor.id]
    const level = factor.levels.find((l) => l.id === levelId)
    if (level) parts.push(level.label)
  }
  return parts.join(' · ')
}

/** Headline-style stats (prob reaching each horizon, median age at death) computed directly from a survival curve - used for the change #1/#2 columns, which don't have a real Profile to hand computeHeadlineStats (the smoking quit-now progression isn't a static profile). */
function columnFromCurve(label: string, color: string, curve: SurvivalPoint[], currentAge: number, horizons: number[]): HeadlineColumn {
  const probReaching: Record<number, number> = {}
  for (const h of horizons) probReaching[h] = probabilityReaching(curve, h)
  return { label, color, currentAge, probReaching, medianRemainingYears: medianRemainingLifetime(curve) }
}

export interface OddsResults {
  // Main-chart curves
  youBand: ReturnType<typeof survivalCurveWithBand>
  averageCurve: SurvivalPoint[]
  averageLabel: string
  referenceAge: number

  // Levers (ranked list + which two are plotted)
  levers: LeverResult[]
  change1Lever: LeverResult | null
  change2Lever: LeverResult | null
  change2IsDefault: boolean
  change1Curve: SurvivalPoint[] | null
  change2Curve: SurvivalPoint[] | null
  change1Series: ChangeSeries | null
  change2Series: ChangeSeries | null
  /** Click any lever in the ranked list to plot it as Change #2 (Change #1 is always the top-ranked lever, fixed). */
  onSelectChange2: (leverId: string) => void
  /** Clears the override, going back to the default (2nd-ranked) lever. */
  onResetChange2: () => void

  // Headline numbers
  horizons: number[] // HORIZONS filtered to those > profile.age
  youStats: ReturnType<typeof computeHeadlineStats>
  headlineColumns: HeadlineColumn[]

  // Icon array / age-horizon slider
  minHorizon: number
  maxHorizon: number
  clampedHorizonAge: number
  youIcons: { alive: number; dead: number }
  change1Alive: number | null

  // Cause-of-death breakdowns
  youCauses: ReturnType<typeof causeBreakdown>
  averageCauses: ReturnType<typeof causeBreakdown>
  orderedCauseList: { id: CauseId; label: string }[]

  youMedianAge: number | null
}

/**
 * All derived results for a single profile - curves, lever ranking/selection,
 * headline stats, icon-array counts, cause breakdowns. Owns the "which lever is
 * Change #2" override state internally (reset automatically whenever `profile`
 * changes identity, via the React-documented "adjust state during render"
 * pattern - not a `useEffect`, so there's no extra render/flash).
 */
export function useOddsResults(profile: Profile, horizonAge: number): OddsResults {
  // Which lever is plotted as "Change #2" - null means "use the default (2nd
  // ranked) lever". Reset whenever the profile changes, since the ranked list
  // (and which levers even qualify) can change out from under a stale pick.
  const [prevProfile, setPrevProfile] = useState(profile)
  const [overrideChange2Id, setOverrideChange2Id] = useState<string | null>(null)
  if (profile !== prevProfile) {
    setPrevProfile(profile)
    setOverrideChange2Id(null)
  }

  const youBand = useMemo(() => survivalCurveWithBand(model, profile), [profile])
  const averageCurve = useMemo(() => baselineSurvivalCurve(model, profile.sex, profile.age), [profile.sex, profile.age])
  const averageLabel = `Average ${profile.sex}, age ${profile.age}`
  const referenceAge = useMemo(() => profile.age + (medianRemainingLifetime(averageCurve) ?? meanRemainingLifetime(averageCurve)), [averageCurve, profile.age])

  const levers = useMemo(() => leverAnalysis(model, profile), [profile])
  const defaultTop2 = useMemo(() => pickDefaultLevers(levers, 2), [levers])
  const change1Lever = defaultTop2[0] ?? null
  const defaultChange2Lever = defaultTop2[1] ?? null
  const change2Lever = useMemo(() => {
    if (!overrideChange2Id || overrideChange2Id === change1Lever?.id) return defaultChange2Lever
    return levers.find((l) => l.id === overrideChange2Id) ?? defaultChange2Lever
  }, [overrideChange2Id, change1Lever, defaultChange2Lever, levers])
  const change2IsDefault = change2Lever?.id === defaultChange2Lever?.id

  const change1Curve = useMemo(() => (change1Lever ? survivalCurveForLever(model, profile, change1Lever) : null), [change1Lever, profile])
  const change2Curve = useMemo(() => (change2Lever ? survivalCurveForLever(model, profile, change2Lever) : null), [change2Lever, profile])

  const change1Series: ChangeSeries | null = useMemo(
    () => (change1Lever && change1Curve ? { label: change1Lever.phrase, color: CHANGE1_COLOR, curve: change1Curve, yearsGained: change1Lever.yearsGained } : null),
    [change1Lever, change1Curve],
  )
  const change2Series: ChangeSeries | null = useMemo(
    () => (change2Lever && change2Curve ? { label: change2Lever.phrase, color: CHANGE2_COLOR, curve: change2Curve, yearsGained: change2Lever.yearsGained } : null),
    [change2Lever, change2Curve],
  )

  const horizons = useMemo(() => HORIZONS.filter((h) => h > profile.age), [profile.age])
  const youStats = useMemo(() => computeHeadlineStats(model, profile, HORIZONS), [profile])
  const headlineColumns = useMemo(() => {
    const cols: HeadlineColumn[] = [{ label: 'You', color: YOU_COLOR, currentAge: profile.age, probReaching: youStats.probReaching, medianRemainingYears: youStats.medianRemainingYears, riskAgeYears: youStats.riskAgeYears }]
    if (change1Series) cols.push(columnFromCurve(`+ ${change1Series.label}`, CHANGE1_COLOR, change1Series.curve, profile.age, HORIZONS))
    if (change2Series) cols.push(columnFromCurve(`+ ${change2Series.label}`, CHANGE2_COLOR, change2Series.curve, profile.age, HORIZONS))
    return cols
  }, [profile.age, youStats, change1Series, change2Series])

  const maxHorizon = model.maxAge
  const minHorizon = Math.min(maxHorizon, profile.age + 1)
  const clampedHorizonAge = Math.min(Math.max(horizonAge, minHorizon), maxHorizon)
  const youIcons = useMemo(() => iconArrayCounts(model, profile, clampedHorizonAge), [profile, clampedHorizonAge])
  const change1Alive = useMemo(() => (change1Curve ? Math.round(Math.max(0, Math.min(1, probabilityReaching(change1Curve, clampedHorizonAge))) * 100) : null), [change1Curve, clampedHorizonAge])

  const youCauses = useMemo(() => causeBreakdown(model, profile), [profile])
  const averageCauses = useMemo(() => averageCauseBreakdown(model, profile.sex, profile.age), [profile.sex, profile.age])

  const orderedCauseList = useMemo(() => {
    const rank = new Map(CANONICAL_CAUSE_ORDER.map((id, i) => [id, i]))
    return [...model.causes.list].sort((x, y) => (rank.get(x.id) ?? 99) - (rank.get(y.id) ?? 99))
  }, [])

  const youMedianAge = youStats.medianRemainingYears != null ? Math.round(profile.age + youStats.medianRemainingYears) : null

  return {
    youBand,
    averageCurve,
    averageLabel,
    referenceAge,
    levers,
    change1Lever,
    change2Lever,
    change2IsDefault,
    change1Curve,
    change2Curve,
    change1Series,
    change2Series,
    onSelectChange2: setOverrideChange2Id,
    onResetChange2: () => setOverrideChange2Id(null),
    horizons,
    youStats,
    headlineColumns,
    minHorizon,
    maxHorizon,
    clampedHorizonAge,
    youIcons,
    change1Alive,
    youCauses,
    averageCauses,
    orderedCauseList,
    youMedianAge,
  }
}
