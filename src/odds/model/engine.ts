// Pure, framework-free math for the Odds model. No React, no DOM, no I/O.
//
// Core relation (from PLAN.md "Model contract"):
//   h(a)            = -ln(1 - qx(a))                         baseline annual hazard at age a
//   h_profile(a)    = h(a) * exp(sum logHR(a)) / calibration(a) + sum delta(a)
//   q_profile(a)    = 1 - exp(-h_profile(a))
//   survival        = product of (1 - q_profile) from the current age forward
//
// A key identity used throughout: the "average person your age and sex" is the
// population average, and by construction calibration(a) = E[RR(X,a)] among the
// living at a. So the average profile's hazard reduces to h(a) itself - the
// baseline life table hazard, with no factor terms. We use that directly instead
// of re-deriving it from a "neutral" set of factor levels.

import type { AdditiveFactor, CauseId, Factor, OddsModel, Sex } from './types.ts'

export interface Profile {
  sex: Sex
  age: number // current age, 25-90 in the UI but the engine doesn't enforce that
  factors: Record<string, string> // factorId -> levelId
  additive: Record<string, string> // additiveFactorId -> levelId
}

export interface SurvivalPoint {
  age: number
  survival: number // P(alive at exact age | alive at profile.age), in [0,1]
}

const EPS = 1e-12

function clamp01(x: number): number {
  if (Number.isNaN(x)) return 0
  return Math.min(1, Math.max(0, x))
}

/** Find the age-band index (band lower bounds, e.g. [25, 65, 80]) that `age` falls in. */
export function bandIndexForAge(ageBands: number[], age: number): number {
  let idx = 0
  for (let i = 0; i < ageBands.length; i++) {
    if (age >= ageBands[i]) idx = i
    else break
  }
  return idx
}

/**
 * Reads a per-band array (logHR or se) at `age`. With `anchorAges` present and
 * matching `values` in length, linearly interpolates between anchors (flat
 * before the first / after the last anchor) so curves don't kink at band
 * edges. Otherwise falls back to the `ageBands` step function.
 */
function interpolateByAge(ageBands: number[], anchorAges: number[] | undefined, values: number[], age: number): number {
  if (!values || values.length === 0) return 0
  if (!anchorAges || anchorAges.length !== values.length) {
    const i = bandIndexForAge(ageBands, age)
    return values[Math.min(i, values.length - 1)] ?? 0
  }
  const last = anchorAges.length - 1
  if (last <= 0 || age <= anchorAges[0]) return values[0] ?? 0
  if (age >= anchorAges[last]) return values[last] ?? 0
  for (let i = 0; i < last; i++) {
    if (age >= anchorAges[i] && age <= anchorAges[i + 1]) {
      const span = anchorAges[i + 1] - anchorAges[i]
      const t = span > 0 ? (age - anchorAges[i]) / span : 0
      return values[i] + t * (values[i + 1] - values[i])
    }
  }
  return values[last] ?? 0
}

// The universal "I don't know" level id, valid on every factor and the gun
// additive factor. It is never stored as a real key in logHR/prevalence/delta -
// its value is always computed on the fly (a prevalence-weighted mixture for a
// multiplicative factor, or a flat 0 for an additive one) so it works the same
// way whether the mock model or the real pipeline's model.json set it up.
const NOT_SURE_ID = 'not_sure'

function rawFactorLogHR(factor: Factor, sex: Sex, levelId: string, age: number): number {
  if (levelId === factor.reference) return 0
  const bySex = factor.logHR[sex]
  const arr = bySex?.[levelId]
  if (!arr || arr.length === 0) return 0
  return interpolateByAge(factor.ageBands, factor.anchorAges, arr, age)
}

/**
 * "Not sure" / skip, for a multiplicative factor: RR_f(a) = sum over real levels
 * of prevalence(level, a) * exp(logHR(level, a)), i.e. the population's average
 * relative risk at that age given no information about which level the person
 * is actually at. Returned as a log, so it drops into sumLogHR like any other term.
 */
function notSureLogHR(factor: Factor, sex: Sex, age: number): number {
  const prevBySex = factor.prevalence[sex]
  if (!prevBySex) return 0
  let rr = 0
  let totalPrev = 0
  for (const level of factor.levels) {
    if (level.id === NOT_SURE_ID) continue
    const prevArr = prevBySex[level.id]
    if (!prevArr || prevArr.length === 0) continue
    const i = Math.max(0, Math.min(Math.round(age), prevArr.length - 1))
    const p = prevArr[i] ?? 0
    if (p <= 0) continue
    rr += p * Math.exp(rawFactorLogHR(factor, sex, level.id, age))
    totalPrev += p
  }
  if (totalPrev <= 0) return 0
  return Math.log(rr / totalPrev)
}

function factorLogHR(factor: Factor, sex: Sex, levelId: string, age: number): number {
  if (levelId === NOT_SURE_ID) return notSureLogHR(factor, sex, age)
  return rawFactorLogHR(factor, sex, levelId, age)
}

function additiveDelta(factor: AdditiveFactor, sex: Sex, levelId: string, age: number, maxAge: number): number {
  if (levelId === NOT_SURE_ID) return 0 // population average by construction
  const bySex = factor.delta[sex]
  const arr = bySex?.[levelId]
  if (!arr || arr.length === 0) return 0
  const i = Math.max(0, Math.min(Math.round(age), maxAge, arr.length - 1))
  return arr[i] ?? 0
}

function factorSE(factor: Factor, sex: Sex, levelId: string, age: number): number {
  // "Not sure" collapses the uncertainty band to the point estimate - the
  // mixture above is itself already an average over the real levels' spread,
  // and mixing in each level's own sampling error is out of scope for this model.
  if (levelId === factor.reference || levelId === NOT_SURE_ID) return 0
  const bySex = factor.se?.[sex]
  const arr = bySex?.[levelId]
  if (!arr || arr.length === 0) return 0
  return interpolateByAge(factor.ageBands, factor.anchorAges, arr, age)
}

function qFromHazard(hazard: number, age: number, maxAge: number): number {
  if (Math.round(age) >= maxAge) return 1
  return clamp01(1 - Math.exp(-hazard))
}

/** Baseline life-table hazard h(a) = -ln(1 - qx(a)), i.e. the "average person" hazard. */
export function baselineHazardAtAge(model: OddsModel, sex: Sex, age: number): number {
  const a = Math.max(0, Math.min(Math.round(age), model.maxAge))
  const qx = model.baseline.qx[sex][a] ?? 1
  return -Math.log(Math.max(EPS, 1 - Math.min(qx, 1 - EPS)))
}

/** Sum of logHR across all multiplicative factors selected in `profile`, at `age`. */
export function sumLogHR(model: OddsModel, profile: Profile, age: number): number {
  let sum = 0
  for (const factor of model.factors) {
    const levelId = profile.factors[factor.id]
    if (!levelId) continue
    sum += factorLogHR(factor, profile.sex, levelId, age)
  }
  return sum
}

/** Sum of additive excess hazard across all additive factors selected in `profile`, at `age`. */
export function sumAdditiveDelta(model: OddsModel, profile: Profile, age: number): number {
  let sum = 0
  for (const factor of model.additive) {
    const levelId = profile.additive[factor.id]
    if (!levelId) continue
    sum += additiveDelta(factor, profile.sex, levelId, age, model.maxAge)
  }
  return sum
}

/**
 * When 2+ multiplicative factors are "not sure", each factor's independent
 * prevalence-weighted mixture (notSureLogHR) is only exactly right if factors
 * are uncorrelated in the population - which they generally aren't (e.g.
 * smoking and income). notSureCorrection supplies the fix: a multiplier on the
 * combined RR, keyed by the sorted+joined ids of the not-sure factors, sized so
 * that "every factor not sure" reproduces the average-person curve exactly.
 * Missing key (including the mock's empty map) = 1, i.e. no correction.
 */
function notSureCorrectionFactor(model: OddsModel, profile: Profile, age: number): number {
  const notSureFactorIds = model.factors
    .filter((f) => profile.factors[f.id] === NOT_SURE_ID)
    .map((f) => f.id)
    .sort()
  if (notSureFactorIds.length < 2) return 1
  const key = notSureFactorIds.join('+')
  const arr = model.notSureCorrection?.[profile.sex]?.[key]
  if (!arr || arr.length === 0) return 1
  const i = Math.max(0, Math.min(Math.round(age), arr.length - 1))
  return arr[i] ?? 1
}

/** Annual hazard h_profile(a) for a full profile at a given age. */
export function profileHazardAtAge(model: OddsModel, profile: Profile, age: number): number {
  const h = baselineHazardAtAge(model, profile.sex, age)
  const calibration = model.calibration[profile.sex][Math.max(0, Math.min(Math.round(age), model.maxAge))] || 1
  const rr = Math.exp(sumLogHR(model, profile, age)) * notSureCorrectionFactor(model, profile, age)
  return (h * rr) / calibration + sumAdditiveDelta(model, profile, age)
}

/** Annual death probability q_profile(a) for a full profile at a given age. */
export function profileQxAtAge(model: OddsModel, profile: Profile, age: number): number {
  return qFromHazard(profileHazardAtAge(model, profile, age), age, model.maxAge)
}

/**
 * Annual hazard with every selected multiplicative factor's logHR shifted by
 * `z` standard errors (combined as sqrt(sum of variances), treating factors as
 * independent - a simplification, not a rigorous joint CI). Used to build the
 * uncertainty band around the "you" curve: z=+1.96 is the pessimistic
 * (higher-hazard) bound, z=-1.96 the optimistic one. Factors with no `se` in
 * the model contribute 0 variance, so the band collapses to the point estimate.
 */
function profileHazardAtAgeWithZ(model: OddsModel, profile: Profile, age: number, z: number): number {
  const h = baselineHazardAtAge(model, profile.sex, age)
  const calibration = model.calibration[profile.sex][Math.max(0, Math.min(Math.round(age), model.maxAge))] || 1
  let logHR = 0
  let variance = 0
  for (const factor of model.factors) {
    const levelId = profile.factors[factor.id]
    if (!levelId) continue
    logHR += factorLogHR(factor, profile.sex, levelId, age)
    const se = factorSE(factor, profile.sex, levelId, age)
    variance += se * se
  }
  const rr = Math.exp(logHR + z * Math.sqrt(variance)) * notSureCorrectionFactor(model, profile, age)
  return (h * rr) / calibration + sumAdditiveDelta(model, profile, age)
}

/**
 * Survival curve conditional on being alive at `profile.age`: survival[profile.age] = 1,
 * then survival[a+1] = survival[a] * (1 - q_profile(a)), through model.maxAge.
 */
export function survivalCurve(model: OddsModel, profile: Profile): SurvivalPoint[] {
  const startAge = Math.round(profile.age)
  const points: SurvivalPoint[] = [{ age: startAge, survival: 1 }]
  let s = 1
  for (let a = startAge; a < model.maxAge; a++) {
    const q = profileQxAtAge(model, profile, a)
    s *= 1 - q
    points.push({ age: a + 1, survival: clamp01(s) })
  }
  return points
}

/** Survival curve for the average person of the same sex, from the same current age. */
export function baselineSurvivalCurve(model: OddsModel, sex: Sex, fromAge: number): SurvivalPoint[] {
  const startAge = Math.round(fromAge)
  const points: SurvivalPoint[] = [{ age: startAge, survival: 1 }]
  let s = 1
  for (let a = startAge; a < model.maxAge; a++) {
    const q = qFromHazard(baselineHazardAtAge(model, sex, a), a, model.maxAge)
    s *= 1 - q
    points.push({ age: a + 1, survival: clamp01(s) })
  }
  return points
}

/** Cumulative probability of death by each future age, aligned to a survival curve. */
export function cumulativeDeathProbability(curve: SurvivalPoint[]): SurvivalPoint[] {
  return curve.map((p) => ({ age: p.age, survival: clamp01(1 - p.survival) }))
}

export interface SurvivalBandPoint extends SurvivalPoint {
  survivalLow: number // pessimistic bound (higher hazard, se pushed up)
  survivalHigh: number // optimistic bound (lower hazard, se pushed down)
}

/**
 * The "you" survival curve plus a +/-1.96se uncertainty band on the
 * multiplicative factors (see profileHazardAtAgeWithZ). With no `se` on any
 * selected factor the band collapses onto the point curve - which is what the
 * mock model's factors carry by default, since se there is only a placeholder.
 */
export function survivalCurveWithBand(model: OddsModel, profile: Profile): SurvivalBandPoint[] {
  const startAge = Math.round(profile.age)
  const points: SurvivalBandPoint[] = [{ age: startAge, survival: 1, survivalLow: 1, survivalHigh: 1 }]
  let s = 1
  let sLow = 1
  let sHigh = 1
  for (let a = startAge; a < model.maxAge; a++) {
    const q = profileQxAtAge(model, profile, a)
    const qPessimistic = qFromHazard(profileHazardAtAgeWithZ(model, profile, a, 1.96), a, model.maxAge)
    const qOptimistic = qFromHazard(profileHazardAtAgeWithZ(model, profile, a, -1.96), a, model.maxAge)
    s *= 1 - q
    sLow *= 1 - qPessimistic
    sHigh *= 1 - qOptimistic
    points.push({ age: a + 1, survival: clamp01(s), survivalLow: clamp01(sLow), survivalHigh: clamp01(sHigh) })
  }
  return points
}

/**
 * Years of life expectancy separating two survival curves that start at the
 * same age: integral(curveA - curveB) da = LE_A - LE_B exactly (both are
 * trapezoidal integrals over the same age grid), so this is also the correct
 * value for the shaded "gap" area drawn between the "you" and "average" curves.
 */
export function lifeExpectancyGap(curveA: SurvivalPoint[], curveB: SurvivalPoint[]): number {
  return meanRemainingLifetime(curveA) - meanRemainingLifetime(curveB)
}

function survivalAt(curve: SurvivalPoint[], age: number): number {
  if (curve.length === 0) return 0
  const first = curve[0].age
  const idx = Math.round(age) - first
  if (idx <= 0) return curve[0].survival
  if (idx >= curve.length) return curve[curve.length - 1].survival
  return curve[idx].survival
}

/** P(die before `targetAge` | alive at curve's starting age). */
export function probabilityDyingBefore(curve: SurvivalPoint[], targetAge: number): number {
  return clamp01(1 - survivalAt(curve, targetAge))
}

/** P(reach `targetAge` | alive at curve's starting age). */
export function probabilityReaching(curve: SurvivalPoint[], targetAge: number): number {
  return survivalAt(curve, targetAge)
}

/**
 * Median remaining lifetime in years, linearly interpolated between the two
 * ages that bracket survival = 0.5. Returns null if the curve never crosses 0.5
 * within the model's age range (vanishingly rare, but the reference/mock curves
 * can in principle be given a floor above 0.5 for a young, low-risk profile).
 */
export function medianRemainingLifetime(curve: SurvivalPoint[]): number | null {
  const startAge = curve[0]?.age ?? 0
  for (let i = 1; i < curve.length; i++) {
    const prev = curve[i - 1]
    const cur = curve[i]
    if (cur.survival <= 0.5 && prev.survival > 0.5) {
      const span = prev.survival - cur.survival
      const frac = span > EPS ? (prev.survival - 0.5) / span : 0
      const ageAtMedian = prev.age + frac * (cur.age - prev.age)
      return ageAtMedian - startAge
    }
  }
  return null
}

/** Mean remaining lifetime in years: trapezoidal area under the survival curve. */
export function meanRemainingLifetime(curve: SurvivalPoint[]): number {
  let area = 0
  for (let i = 1; i < curve.length; i++) {
    const dx = curve[i].age - curve[i - 1].age
    area += ((curve[i - 1].survival + curve[i].survival) / 2) * dx
  }
  return area
}

/**
 * "Risk age": the age at which an average person of the same sex has your
 * current annual hazard. Finds where baseline hazard h(a) crosses the
 * profile's hazard at its current age, log-linearly interpolating between the
 * two bracketing integer ages (hazard is ~monotone increasing over adult ages).
 */
export function riskAge(model: OddsModel, profile: Profile): number {
  const targetH = profileHazardAtAge(model, profile, profile.age)
  const logTarget = Math.log(Math.max(EPS, targetH))

  let prevAge = 0
  let prevLogH = Math.log(Math.max(EPS, baselineHazardAtAge(model, profile.sex, 0)))
  for (let a = 1; a <= model.maxAge; a++) {
    const h = Math.max(EPS, baselineHazardAtAge(model, profile.sex, a))
    const logH = Math.log(h)
    if (logH >= logTarget) {
      const span = logH - prevLogH
      const frac = span > EPS ? (logTarget - prevLogH) / span : 0
      return prevAge + frac * (a - prevAge)
    }
    prevAge = a
    prevLogH = logH
  }
  return model.maxAge
}

export interface HeadlineStats {
  probReaching: Record<number, number> // horizon age -> P(reach it)
  medianRemainingYears: number | null
  meanRemainingYears: number
  riskAgeYears: number
  currentAge: number
}

export const DEFAULT_HORIZONS = [65, 75, 85, 95]

export function computeHeadlineStats(model: OddsModel, profile: Profile, horizons: number[] = DEFAULT_HORIZONS): HeadlineStats {
  const curve = survivalCurve(model, profile)
  const probReaching: Record<number, number> = {}
  for (const h of horizons) {
    if (h > profile.age) probReaching[h] = probabilityReaching(curve, h)
  }
  return {
    probReaching,
    medianRemainingYears: medianRemainingLifetime(curve),
    meanRemainingYears: meanRemainingLifetime(curve),
    riskAgeYears: riskAge(model, profile),
    currentAge: profile.age,
  }
}

/** Icon-array counts: out of `total` people like this profile, how many are alive at `horizonAge`. */
export function iconArrayCounts(model: OddsModel, profile: Profile, horizonAge: number, total = 100): { alive: number; dead: number } {
  const curve = survivalCurve(model, profile)
  const p = probabilityReaching(curve, horizonAge)
  const alive = Math.round(clamp01(p) * total)
  return { alive, dead: total - alive }
}

export interface LeverResult {
  id: string // factor.id or additive.id
  isAdditive: boolean
  factorLabel: string
  phrase: string // short imperative for the chart legend/lever list, e.g. "Quit smoking"
  currentLevelId: string
  currentLevelLabel: string
  targetLevelId: string // may be the QUIT_NOW_TARGET sentinel (smoking only)
  targetLevelLabel: string
  actionable: boolean // false = "circumstance" (e.g. education, income) - still ranked, styled differently
  yearsGained: number
}

/**
 * Smoking's "current -> former" lever is special-cased: instead of instantly
 * swapping to a single former-smoker level for the whole remaining lifetime, it
 * walks the former-smoker levels the model provides (their ids must be ordered
 * by rising years-since-quit, e.g. "former_lt10", "former_10to19", "former_20plus")
 * and, for each future age, uses the level matching (age - quitAge). Triggered
 * by the QUIT_NOW_TARGET sentinel, whether that comes from a data-driven
 * `factor.lever.to[...]` mapping or the legacy hard-coded fallback below.
 */
export const QUIT_NOW_TARGET = 'quit_now'
const SMOKING_FACTOR_ID = 'smoking'
const SMOKING_CURRENT_LEVEL = 'current'
const SMOKING_FORMER_PROGRESSION = ['former_lt10', 'former_10to19', 'former_20plus']
// Years-since-quit at which each progression level in SMOKING_FORMER_PROGRESSION starts applying.
const SMOKING_FORMER_THRESHOLDS = [0, 10, 20]

function smokingProgressionLevelForYearsSinceQuit(factor: Factor, yearsSinceQuit: number): string {
  let level = SMOKING_FORMER_PROGRESSION[0]
  for (let i = 0; i < SMOKING_FORMER_THRESHOLDS.length; i++) {
    if (yearsSinceQuit >= SMOKING_FORMER_THRESHOLDS[i] && factor.levels.some((l) => l.id === SMOKING_FORMER_PROGRESSION[i])) {
      level = SMOKING_FORMER_PROGRESSION[i]
    }
  }
  return level
}

function survivalCurveWithQuitProgression(model: OddsModel, profile: Profile, factor: Factor): SurvivalPoint[] {
  const startAge = Math.round(profile.age)
  const points: SurvivalPoint[] = [{ age: startAge, survival: 1 }]
  let s = 1
  for (let a = startAge; a < model.maxAge; a++) {
    const yearsSinceQuit = a - startAge
    const levelId = smokingProgressionLevelForYearsSinceQuit(factor, yearsSinceQuit)
    const stepProfile: Profile = { ...profile, factors: { ...profile.factors, [factor.id]: levelId } }
    const q = profileQxAtAge(model, stepProfile, a)
    s *= 1 - q
    points.push({ age: a + 1, survival: clamp01(s) })
  }
  return points
}

/** Mean remaining lifetime for a profile where one factor's level is swapped, honoring the smoking quit progression. */
function meanRemainingLifetimeWithSwap(model: OddsModel, profile: Profile, factor: Factor, newLevelId: string): number {
  if (newLevelId === QUIT_NOW_TARGET) {
    return meanRemainingLifetime(survivalCurveWithQuitProgression(model, profile, factor))
  }
  const swapped: Profile = { ...profile, factors: { ...profile.factors, [factor.id]: newLevelId } }
  return meanRemainingLifetime(survivalCurve(model, swapped))
}

/** Survival curve for a profile with one factor's level swapped in - used for lever counterfactual previews. */
export function survivalCurveWithSwap(model: OddsModel, profile: Profile, factorId: string, newLevelId: string): SurvivalPoint[] {
  const factor = model.factors.find((f) => f.id === factorId)
  if (factor && newLevelId === QUIT_NOW_TARGET) {
    return survivalCurveWithQuitProgression(model, profile, factor)
  }
  const swapped: Profile = { ...profile, factors: { ...profile.factors, [factorId]: newLevelId } }
  return survivalCurve(model, swapped)
}

/** Returns a copy of `profile` with one additive factor's level swapped - for the gun-panel effect estimate and its preview curve. */
export function withAdditiveLevel(profile: Profile, additiveFactorId: string, levelId: string): Profile {
  return { ...profile, additive: { ...profile.additive, [additiveFactorId]: levelId } }
}

/** Years of life expectancy the current additive-factor selection costs (or gains) vs a reference level, e.g. gun ownership vs "none". */
export function additiveLeverYears(model: OddsModel, profile: Profile, additiveFactorId: string, referenceLevelId: string): number {
  const current = meanRemainingLifetime(survivalCurve(model, profile))
  const reference = meanRemainingLifetime(survivalCurve(model, withAdditiveLevel(profile, additiveFactorId, referenceLevelId)))
  return current - reference
}

/** Survival curve for a `LeverResult` applied to `profile` - dispatches between the multiplicative-factor and additive-factor swap paths. */
export function survivalCurveForLever(model: OddsModel, profile: Profile, lever: LeverResult): SurvivalPoint[] {
  if (lever.isAdditive) {
    return survivalCurve(model, withAdditiveLevel(profile, lever.id, lever.targetLevelId))
  }
  return survivalCurveWithSwap(model, profile, lever.id, lever.targetLevelId)
}

// A lever below this is noise, not advice - hide it.
export const MIN_LEVER_YEARS = 0.25

const BMI_FACTOR_ID = 'bmi'
const BMI_TARGET_LEVEL = 'normal'
// Legacy, hard-coded "who is a circumstance, not a habit" - used only when a
// factor has no data-driven `lever.actionable` yet (see PLAN.md round 3).
const LEGACY_NON_ACTIONABLE_FACTOR_IDS = new Set(['education', 'income'])

interface ResolvedLeverTarget {
  targetLevelId: string
  targetLevelLabel: string
  phrase: string
  actionable: boolean
}

/** Data-driven target: reads `factor.lever.to[currentLevelId]`, if the model provides one. */
function dataDrivenFactorTarget(factor: Factor, currentLevelId: string): ResolvedLeverTarget | null {
  if (!factor.lever) return null
  const targetId = factor.lever.to[currentLevelId]
  if (!targetId) return null
  const targetLevel = factor.levels.find((l) => l.id === targetId)
  return {
    targetLevelId: targetId,
    targetLevelLabel: targetId === QUIT_NOW_TARGET ? 'Quit now' : (targetLevel?.label ?? targetId),
    phrase: factor.lever.phrase,
    actionable: factor.lever.actionable,
  }
}

/** Legacy fallback for a multiplicative factor with no `lever` field yet, so the page keeps working against older model.json builds. */
function legacyFactorTarget(model: OddsModel, profile: Profile, factor: Factor, currentLevelId: string, baselineLE: number): ResolvedLeverTarget | null {
  if (factor.id === SMOKING_FACTOR_ID) {
    if (currentLevelId !== SMOKING_CURRENT_LEVEL) return null
    return { targetLevelId: QUIT_NOW_TARGET, targetLevelLabel: 'Quit now', phrase: 'Quit smoking', actionable: true }
  }

  const candidateLevels = factor.id === BMI_FACTOR_ID ? factor.levels.filter((l) => l.id === BMI_TARGET_LEVEL) : factor.levels

  let bestLevelId = currentLevelId
  let bestLE = baselineLE
  for (const level of candidateLevels) {
    if (level.id === currentLevelId || level.id === NOT_SURE_ID) continue
    const le = meanRemainingLifetimeWithSwap(model, profile, factor, level.id)
    if (le > bestLE) {
      bestLE = le
      bestLevelId = level.id
    }
  }
  if (bestLevelId === currentLevelId) return null
  const bestLevel = factor.levels.find((l) => l.id === bestLevelId)
  const label = bestLevel?.label ?? bestLevelId
  return {
    targetLevelId: bestLevelId,
    targetLevelLabel: label,
    phrase: `${factor.label}: ${label}`,
    actionable: !LEGACY_NON_ACTIONABLE_FACTOR_IDS.has(factor.id),
  }
}

/** Data-driven target for an additive factor (e.g. gun ownership). */
function dataDrivenAdditiveTarget(factor: AdditiveFactor, currentLevelId: string): ResolvedLeverTarget | null {
  if (!factor.lever) return null
  const targetId = factor.lever.to[currentLevelId]
  if (!targetId) return null
  const targetLevel = factor.levels.find((l) => l.id === targetId)
  return { targetLevelId: targetId, targetLevelLabel: targetLevel?.label ?? targetId, phrase: factor.lever.phrase, actionable: factor.lever.actionable }
}

/** Legacy fallback for an additive factor with no `lever` field: switch to its first-listed (reference/"none") level. */
function legacyAdditiveTarget(factor: AdditiveFactor, currentLevelId: string): ResolvedLeverTarget | null {
  const referenceLevelId = factor.levels[0]?.id
  if (!referenceLevelId || currentLevelId === referenceLevelId) return null
  const referenceLevel = factor.levels.find((l) => l.id === referenceLevelId)
  const label = referenceLevel?.label ?? referenceLevelId
  return { targetLevelId: referenceLevelId, targetLevelLabel: label, phrase: `${factor.label}: ${label}`, actionable: true }
}

/**
 * Ranked "what moves your odds": every eligible change (>= MIN_LEVER_YEARS),
 * across both multiplicative factors and additive factors, sorted by years
 * gained. "Not sure" is never a current-state lever target (no informed
 * suggestion to make). Prefers each factor's data-driven `lever` field; falls
 * back to hard-coded legacy rules (smoking quit-now, BMI-toward-normal, best
 * unconstrained level for everything else) when the model hasn't shipped
 * `lever` data yet. Callers pick the "top 2" via `pickDefaultLevers` below -
 * this function returns the full honest ranking, actionable or not.
 */
export function leverAnalysis(model: OddsModel, profile: Profile): LeverResult[] {
  const baselineLE = meanRemainingLifetime(survivalCurve(model, profile))
  const results: LeverResult[] = []

  for (const factor of model.factors) {
    const currentLevelId = profile.factors[factor.id]
    if (!currentLevelId || currentLevelId === NOT_SURE_ID) continue

    // A factor that ships `lever` data is authoritative: an unmapped level means "no suggestion"
    // (e.g. never-drinker -> nothing), never a fallback to the unconstrained best level, which
    // would recommend things like starting to drink (J-curve) or gaining weight.
    const resolved = factor.lever
      ? dataDrivenFactorTarget(factor, currentLevelId)
      : legacyFactorTarget(model, profile, factor, currentLevelId, baselineLE)
    if (!resolved) continue

    const targetLE = meanRemainingLifetimeWithSwap(model, profile, factor, resolved.targetLevelId)
    const yearsGained = targetLE - baselineLE
    if (yearsGained < MIN_LEVER_YEARS) continue

    const currentLevel = factor.levels.find((l) => l.id === currentLevelId)
    results.push({
      id: factor.id,
      isAdditive: false,
      factorLabel: factor.label,
      phrase: resolved.phrase,
      currentLevelId,
      currentLevelLabel: currentLevel?.label ?? currentLevelId,
      targetLevelId: resolved.targetLevelId,
      targetLevelLabel: resolved.targetLevelLabel,
      actionable: resolved.actionable,
      yearsGained,
    })
  }

  for (const factor of model.additive) {
    const currentLevelId = profile.additive[factor.id]
    if (!currentLevelId || currentLevelId === NOT_SURE_ID) continue

    const resolved = factor.lever ? dataDrivenAdditiveTarget(factor, currentLevelId) : legacyAdditiveTarget(factor, currentLevelId)
    if (!resolved) continue

    const yearsGained = additiveLeverYears(model, profile, factor.id, resolved.targetLevelId) * -1
    if (yearsGained < MIN_LEVER_YEARS) continue

    const currentLevel = factor.levels.find((l) => l.id === currentLevelId)
    results.push({
      id: factor.id,
      isAdditive: true,
      factorLabel: factor.label,
      phrase: resolved.phrase,
      currentLevelId,
      currentLevelLabel: currentLevel?.label ?? currentLevelId,
      targetLevelId: resolved.targetLevelId,
      targetLevelLabel: resolved.targetLevelLabel,
      actionable: resolved.actionable,
      yearsGained,
    })
  }

  return results.sort((a, b) => b.yearsGained - a.yearsGained)
}

/**
 * The chart's default top-2 changes: actionable levers first (habits you can
 * change), falling back to non-actionable "circumstances" (education, income)
 * only if fewer than `count` actionable levers clear the years floor. `levers`
 * must already be MIN_LEVER_YEARS-filtered (leverAnalysis's output).
 */
export function pickDefaultLevers(levers: LeverResult[], count = 2): LeverResult[] {
  const actionable = levers.filter((l) => l.actionable)
  if (actionable.length >= count) return actionable.slice(0, count)
  const nonActionable = levers.filter((l) => !l.actionable)
  return [...actionable, ...nonActionable].slice(0, count)
}

// --- Cause of death split (PLAN.md "Cause split") ---
//
// The all-cause curve above always drives the headline chart; nothing here
// changes it. For each cause c: raw_c(a) = share_c(a) * exp(sum causeLogHR_c) /
// causeCalibration_c(a), rescaled so the raw values sum to the *multiplicative*
// part of h_profile(a) (i.e. h_profile minus the additive terms). The additive
// factor's delta is then added onto whichever single cause it's mapped to
// (guns -> suicide_homicide), and the result is clamped at 0 - which means the
// per-cause hazards can sum to slightly less than h_profile(a) when a clamp
// bites (e.g. a "no gun" profile's negative delta pushing suicide_homicide
// below 0). That's the one approximation the plan accepts explicitly; nothing
// beyond the clamp is re-normalized.

function clampAgeIdx(age: number, maxAge: number): number {
  return Math.max(0, Math.min(Math.round(age), maxAge))
}

function rawCauseFactorLogHR(model: OddsModel, causeId: CauseId, factor: Factor, sex: Sex, levelId: string, age: number): number {
  if (levelId === factor.reference) return 0
  const arr = model.causes.logHR[causeId]?.[factor.id]?.[sex]?.[levelId]
  if (!arr || arr.length === 0) return 0
  return interpolateByAge(factor.ageBands, factor.anchorAges, arr, age)
}

/** Same prevalence-weighted mixture as notSureLogHR, but for one cause's logHR table. */
function notSureCauseLogHR(model: OddsModel, causeId: CauseId, factor: Factor, sex: Sex, age: number): number {
  const prevBySex = factor.prevalence[sex]
  if (!prevBySex) return 0
  let rr = 0
  let totalPrev = 0
  for (const level of factor.levels) {
    if (level.id === NOT_SURE_ID) continue
    const prevArr = prevBySex[level.id]
    if (!prevArr || prevArr.length === 0) continue
    const i = Math.max(0, Math.min(Math.round(age), prevArr.length - 1))
    const p = prevArr[i] ?? 0
    if (p <= 0) continue
    rr += p * Math.exp(rawCauseFactorLogHR(model, causeId, factor, sex, level.id, age))
    totalPrev += p
  }
  if (totalPrev <= 0) return 0
  return Math.log(rr / totalPrev)
}

function causeFactorLogHR(model: OddsModel, causeId: CauseId, factor: Factor, sex: Sex, levelId: string, age: number): number {
  if (levelId === NOT_SURE_ID) return notSureCauseLogHR(model, causeId, factor, sex, age)
  return rawCauseFactorLogHR(model, causeId, factor, sex, levelId, age)
}

function sumCauseLogHR(model: OddsModel, profile: Profile, causeId: CauseId, age: number): number {
  let sum = 0
  for (const factor of model.factors) {
    const levelId = profile.factors[factor.id]
    if (!levelId) continue
    sum += causeFactorLogHR(model, causeId, factor, profile.sex, levelId, age)
  }
  return sum
}

function causeShare(model: OddsModel, sex: Sex, causeId: CauseId, age: number): number {
  const arr = model.causes.share[sex][causeId]
  return arr?.[clampAgeIdx(age, model.maxAge)] ?? 0
}

function causeCalibration(model: OddsModel, causeId: CauseId, sex: Sex, age: number): number {
  const arr = model.causes.calibration[causeId]?.[sex]
  return arr?.[clampAgeIdx(age, model.maxAge)] ?? 1
}

/** Cause-specific hazards for "you" at a given age: rescaled to sum to h_profile(a) (before the clamp). */
export function causeHazardsAtAge(model: OddsModel, profile: Profile, age: number): Record<CauseId, number> {
  const multiplicativeOnly = profileHazardAtAge(model, profile, age) - sumAdditiveDelta(model, profile, age)

  const raw: Partial<Record<CauseId, number>> = {}
  let rawSum = 0
  for (const { id } of model.causes.list) {
    const share = causeShare(model, profile.sex, id, age)
    const rr = Math.exp(sumCauseLogHR(model, profile, id, age))
    const calibration = Math.max(EPS, causeCalibration(model, id, profile.sex, age))
    const r = (share * rr) / calibration
    raw[id] = r
    rawSum += r
  }

  const result: Partial<Record<CauseId, number>> = {}
  for (const { id } of model.causes.list) {
    result[id] = rawSum > EPS ? (multiplicativeOnly * (raw[id] ?? 0)) / rawSum : 0
  }

  for (const factor of model.additive) {
    const causeId = model.causes.additiveCause[factor.id]
    const levelId = profile.additive[factor.id]
    if (!causeId || !levelId) continue
    const delta = additiveDelta(factor, profile.sex, levelId, age, model.maxAge)
    result[causeId] = (result[causeId] ?? 0) + delta
  }

  for (const { id } of model.causes.list) {
    result[id] = Math.max(0, result[id] ?? 0)
  }
  return result as Record<CauseId, number>
}

/** Cause-specific hazards for the average person of a sex: h(a) * share_c(a) directly, mirroring how the average all-cause curve uses h(a) with no factor terms. */
export function averageCauseHazardsAtAge(model: OddsModel, sex: Sex, age: number): Record<CauseId, number> {
  const h = baselineHazardAtAge(model, sex, age)
  const result: Partial<Record<CauseId, number>> = {}
  for (const { id } of model.causes.list) {
    result[id] = h * causeShare(model, sex, id, age)
  }
  return result as Record<CauseId, number>
}

export interface CauseBreakdown {
  lifetime: Record<CauseId, number> // P(eventually die of cause c | alive at the curve's starting age)
  byAge: { age: number; shares: Record<CauseId, number> }[] // cause mix (fraction of that age's hazard) - for a stacked-share-by-age chart
}

function buildCauseBreakdown(
  model: OddsModel,
  startAge: number,
  survivalAtAge: (age: number) => number,
  qAtAge: (age: number) => number,
  totalHazardAtAge: (age: number) => number,
  causeHazardsAtAgeFn: (age: number) => Record<CauseId, number>,
): CauseBreakdown {
  const lifetime: Partial<Record<CauseId, number>> = {}
  for (const { id } of model.causes.list) lifetime[id] = 0
  const byAge: { age: number; shares: Record<CauseId, number> }[] = []

  for (let a = startAge; a < model.maxAge; a++) {
    const S = survivalAtAge(a)
    const q = qAtAge(a)
    const hTotal = totalHazardAtAge(a)
    const hCauses = causeHazardsAtAgeFn(a)
    const shares: Partial<Record<CauseId, number>> = {}
    for (const { id } of model.causes.list) {
      const hc = hCauses[id] ?? 0
      const frac = hTotal > EPS ? hc / hTotal : 0
      shares[id] = frac
      lifetime[id] = (lifetime[id] ?? 0) + S * q * frac
    }
    byAge.push({ age: a, shares: shares as Record<CauseId, number> })
  }

  return { lifetime: lifetime as Record<CauseId, number>, byAge }
}

/** Lifetime cause-of-death probabilities and cause mix by age, for "you" from the current age. */
export function causeBreakdown(model: OddsModel, profile: Profile): CauseBreakdown {
  const curve = survivalCurve(model, profile)
  const startAge = Math.round(profile.age)
  return buildCauseBreakdown(
    model,
    startAge,
    (a) => survivalAt(curve, a),
    (a) => profileQxAtAge(model, profile, a),
    (a) => profileHazardAtAge(model, profile, a),
    (a) => causeHazardsAtAge(model, profile, a),
  )
}

/** Lifetime cause-of-death probabilities and cause mix by age, for the average person of `sex` from `fromAge`. */
export function averageCauseBreakdown(model: OddsModel, sex: Sex, fromAge: number): CauseBreakdown {
  const curve = baselineSurvivalCurve(model, sex, fromAge)
  const startAge = Math.round(fromAge)
  return buildCauseBreakdown(
    model,
    startAge,
    (a) => survivalAt(curve, a),
    (a) => qFromHazard(baselineHazardAtAge(model, sex, a), a, model.maxAge),
    (a) => baselineHazardAtAge(model, sex, a),
    (a) => averageCauseHazardsAtAge(model, sex, a),
  )
}
