// Tiny dependency-free regression check for engine.ts, run against the mock
// model. Not a test framework - just fast assertions with readable output.
//
//   node --experimental-strip-types src/odds/model/engine.selfcheck.ts
//
// Exits 1 on any failure so it can be wired into CI later if useful.

import { mockModel } from '../data/mockModel.ts'
import type { OddsModel } from './types.ts'
import type { Profile } from './engine.ts'
import {
  additiveLeverYears,
  averageCauseBreakdown,
  bandIndexForAge,
  baselineHazardAtAge,
  baselineSurvivalCurve,
  causeBreakdown,
  computeHeadlineStats,
  iconArrayCounts,
  leverAnalysis,
  lifeExpectancyGap,
  meanRemainingLifetime,
  medianRemainingLifetime,
  pickDefaultLevers,
  profileHazardAtAge,
  profileQxAtAge,
  QUIT_NOW_TARGET,
  riskAge,
  survivalCurve,
  survivalCurveForLever,
  survivalCurveWithBand,
} from './engine.ts'

let failures = 0

function check(name: string, condition: boolean, detail?: string) {
  if (condition) {
    console.log(`PASS  ${name}`)
  } else {
    failures++
    console.log(`FAIL  ${name}${detail ? `  (${detail})` : ''}`)
  }
}

function inRange(x: number, lo: number, hi: number): boolean {
  return x >= lo && x <= hi
}

// --- band index ---
check('bandIndexForAge: below first band clamps to 0', bandIndexForAge([25, 50, 70], 20) === 0)
check('bandIndexForAge: mid band', bandIndexForAge([25, 50, 70], 55) === 1)
check('bandIndexForAge: top band', bandIndexForAge([25, 50, 70], 90) === 2)

// --- baseline hazard is monotone increasing (Gompertz-Makeham) ---
{
  let monotone = true
  for (let a = 1; a <= mockModel.maxAge; a++) {
    if (baselineHazardAtAge(mockModel, 'female', a) < baselineHazardAtAge(mockModel, 'female', a - 1)) {
      monotone = false
      break
    }
  }
  check('baseline hazard is non-decreasing with age (female)', monotone)
}

// --- baseline life expectancy roughly matches US period life expectancy ---
{
  const femaleLE = meanRemainingLifetime(baselineSurvivalCurve(mockModel, 'female', 0))
  const maleLE = meanRemainingLifetime(baselineSurvivalCurve(mockModel, 'male', 0))
  check('female life expectancy at birth ~ 79-83y', inRange(femaleLE, 79, 83), `got ${femaleLE.toFixed(2)}`)
  check('male life expectancy at birth ~ 74-78y', inRange(maleLE, 74, 78), `got ${maleLE.toFixed(2)}`)
}

// --- profiles ---
const healthy: Profile = {
  sex: 'female',
  age: 40,
  factors: { smoking: 'never', education: 'ba_plus', income: 'ge5', bmi: 'normal' },
  additive: { guns: 'none' },
}
const highRisk: Profile = {
  sex: 'male',
  age: 40,
  factors: { smoking: 'current', education: 'less_than_hs', income: 'lt2', bmi: 'obese2' },
  additive: { guns: 'handgun_owner' },
}
const unsure: Profile = {
  sex: 'male',
  age: 40,
  factors: { smoking: 'not_sure', education: 'not_sure', income: 'not_sure', bmi: 'not_sure' },
  additive: { guns: 'not_sure' },
}

// --- qx and survival stay in [0,1] and survival is non-increasing ---
{
  let allValid = true
  for (const profile of [healthy, highRisk]) {
    for (let a = profile.age; a < mockModel.maxAge; a++) {
      const q = profileQxAtAge(mockModel, profile, a)
      if (!inRange(q, 0, 1)) allValid = false
    }
    const curve = survivalCurve(mockModel, profile)
    for (let i = 1; i < curve.length; i++) {
      if (curve[i].survival > curve[i - 1].survival + 1e-9) allValid = false
    }
  }
  check('q_profile in [0,1] and survival curves are non-increasing', allValid)
}

// --- a healthy, high-SES, never-smoked, no-gun profile outlives a high-risk one ---
{
  const leHealthy = meanRemainingLifetime(survivalCurve(mockModel, healthy))
  const leHighRisk = meanRemainingLifetime(survivalCurve(mockModel, highRisk))
  check(
    'healthy profile has longer remaining life expectancy than high-risk profile',
    leHealthy > leHighRisk,
    `healthy=${leHealthy.toFixed(1)} highRisk=${leHighRisk.toFixed(1)}`,
  )
}

// --- risk age: a high-risk 40 year-old should look older than average; a healthy one, not ---
{
  const highRiskAge = riskAge(mockModel, highRisk)
  const healthyAge = riskAge(mockModel, healthy)
  check('high-risk profile risk age is above current age', highRiskAge > highRisk.age, `riskAge=${highRiskAge.toFixed(1)}`)
  check('healthy profile risk age is not above current age', healthyAge <= healthy.age + 1, `riskAge=${healthyAge.toFixed(1)}`)
}

// --- headline stats: reaching a nearer horizon is more likely than a farther one ---
{
  const stats = computeHeadlineStats(mockModel, highRisk)
  const p65 = stats.probReaching[65]
  const p85 = stats.probReaching[85]
  check('P(reach 65) > P(reach 85)', p65 > p85, `p65=${p65.toFixed(3)} p85=${p85.toFixed(3)}`)
  check('median remaining lifetime is set and positive', (medianRemainingLifetime(survivalCurve(mockModel, highRisk)) ?? -1) > 0)
}

// --- icon array always sums to the total ---
{
  const { alive, dead } = iconArrayCounts(mockModel, highRisk, 85, 100)
  check('icon array alive + dead = 100', alive + dead === 100, `alive=${alive} dead=${dead}`)
}

// --- levers: smoking should be the top lever for a current smoker with other bad levels ---
{
  const levers = leverAnalysis(mockModel, highRisk)
  const top = levers[0]
  check('levers is non-empty for a profile with room to improve', levers.length > 0)
  check('smoking is the top lever for a current smoker', top?.id === 'smoking', `top=${top?.id} (${top?.yearsGained.toFixed(2)}y)`)
  check('smoking lever is labeled "Quit now", not a specific former-smoker level', top?.targetLevelLabel === 'Quit now', `label=${top?.targetLevelLabel}`)
  check('smoking lever’s phrase comes from the model’s data-driven lever.phrase', top?.phrase === 'Quit smoking', `phrase=${top?.phrase}`)
  const bmiLever = levers.find((l) => l.id === 'bmi')
  check('BMI lever (if any) only ever targets "normal"', !bmiLever || bmiLever.targetLevelId === 'normal', `bmiLever target=${bmiLever?.targetLevelId}`)
  check('every lever clears the 0.25y floor', levers.every((l) => l.yearsGained >= 0.25))

  const educationLever = levers.find((l) => l.id === 'education')
  const incomeLever = levers.find((l) => l.id === 'income')
  check('education lever (if any) is marked non-actionable (a circumstance)', !educationLever || educationLever.actionable === false)
  check('income lever (if any) is marked non-actionable (a circumstance)', !incomeLever || incomeLever.actionable === false)

  const gunLever = levers.find((l) => l.id === 'guns')
  check('a handgun-owner profile gets an additive (gun) lever in the same ranked list', !!gunLever, `additive levers present: ${levers.filter((l) => l.isAdditive).map((l) => l.id).join(',')}`)
  check('the gun lever is marked actionable', gunLever?.actionable === true)

  for (const l of levers) {
    console.log(`      lever: ${l.phrase} (${l.factorLabel}) -> ${l.targetLevelLabel}: +${l.yearsGained.toFixed(2)}y actionable=${l.actionable}`)
  }
}

// --- pickDefaultLevers: actionable-first, falls back to non-actionable only when <2 actionable clear the floor ---
{
  const levers = leverAnalysis(mockModel, highRisk)
  const top2 = pickDefaultLevers(levers, 2)
  check('pickDefaultLevers returns up to 2 levers', top2.length <= 2 && top2.length > 0, `count=${top2.length}`)
  const actionableCount = levers.filter((l) => l.actionable).length
  if (actionableCount >= 2) {
    check('with 2+ actionable levers available, the default top 2 are both actionable', top2.every((l) => l.actionable))
  } else {
    check('with <2 actionable levers, the default top 2 fills in with non-actionable ones', top2.length === Math.min(2, levers.length))
  }

  // Force a case with fewer than 2 actionable levers: a profile with only the (non-actionable) education/income room to improve.
  const fewActionable: Profile = { sex: 'female', age: 40, factors: { smoking: 'never', education: 'less_than_hs', income: 'lt2', bmi: 'normal' }, additive: { guns: 'none' } }
  const fewLevers = leverAnalysis(mockModel, fewActionable)
  const fewActionableCount = fewLevers.filter((l) => l.actionable).length
  const fewTop2 = pickDefaultLevers(fewLevers, 2)
  check(
    'fallback case: fewer than 2 actionable levers pulls in non-actionable ones to fill the top 2',
    fewActionableCount < 2 ? fewTop2.some((l) => !l.actionable) || fewTop2.length < 2 : true,
    `actionableCount=${fewActionableCount} top2=${fewTop2.map((l) => `${l.id}(${l.actionable})`).join(',')}`,
  )
}

// --- survivalCurveForLever dispatches correctly for both factor and additive levers ---
{
  const levers = leverAnalysis(mockModel, highRisk)
  const smokingLever = levers.find((l) => l.id === 'smoking')
  const gunLever = levers.find((l) => l.id === 'guns')
  if (smokingLever) {
    const curve = survivalCurveForLever(mockModel, highRisk, smokingLever)
    const le = meanRemainingLifetime(curve)
    const baseline = meanRemainingLifetime(survivalCurve(mockModel, highRisk))
    check('survivalCurveForLever (factor/quit-now) improves life expectancy', le > baseline, `le=${le.toFixed(1)} baseline=${baseline.toFixed(1)}`)
  }
  if (gunLever) {
    const curve = survivalCurveForLever(mockModel, highRisk, gunLever)
    const le = meanRemainingLifetime(curve)
    const baseline = meanRemainingLifetime(survivalCurve(mockModel, highRisk))
    check('survivalCurveForLever (additive) improves life expectancy', le > baseline, `le=${le.toFixed(1)} baseline=${baseline.toFixed(1)}`)
  }
}

// --- smoking lever: former/never/not-sure smokers get no smoking lever at all ---
{
  const formerSmoker: Profile = { ...highRisk, factors: { ...highRisk.factors, smoking: 'former_lt10' } }
  const neverSmoker: Profile = { ...highRisk, factors: { ...highRisk.factors, smoking: 'never' } }
  const formerLevers = leverAnalysis(mockModel, formerSmoker)
  const neverLevers = leverAnalysis(mockModel, neverSmoker)
  check('a former smoker gets no smoking lever', !formerLevers.some((l) => l.id === 'smoking'))
  check('a never-smoker gets no smoking lever', !neverLevers.some((l) => l.id === 'smoking'))
}

// --- BMI lever never suggests moving away from "normal" ---
{
  const normalBmiProfile: Profile = { ...highRisk, factors: { ...highRisk.factors, bmi: 'normal' } }
  const bmiLevers = leverAnalysis(mockModel, normalBmiProfile)
  check('a "normal" BMI profile gets no BMI lever', !bmiLevers.some((l) => l.id === 'bmi'))
}

// --- legacy fallback: a factor/additive with no `lever` field still produces a sensible suggestion ---
{
  const strippedModel: OddsModel = {
    ...mockModel,
    factors: mockModel.factors.map((f) => {
      const rest = { ...f }
      delete rest.lever
      return rest
    }),
    additive: mockModel.additive.map((f) => {
      const rest = { ...f }
      delete rest.lever
      return rest
    }),
  }
  const legacyLevers = leverAnalysis(strippedModel, highRisk)
  const legacyTop = legacyLevers[0]
  check('legacy fallback (no lever field) still ranks smoking on top for a current smoker', legacyTop?.id === 'smoking', `top=${legacyTop?.id}`)
  check('legacy fallback smoking target is still the quit-now sentinel', legacyTop?.targetLevelId === QUIT_NOW_TARGET, `target=${legacyTop?.targetLevelId}`)
  const legacyGunLever = legacyLevers.find((l) => l.id === 'guns')
  check('legacy fallback still surfaces an additive (gun) lever for an owner', !!legacyGunLever)
  const legacyEducation = legacyLevers.find((l) => l.id === 'education')
  check('legacy fallback still marks education as non-actionable (hard-coded circumstance list)', !legacyEducation || legacyEducation.actionable === false)
}

// --- smooth age effects: logHR no longer jumps at a band edge when anchorAges is set ---
{
  const smokingFactor = mockModel.factors.find((f) => f.id === 'smoking')!
  const edgeProfile: Profile = { sex: 'male', age: 49, factors: { smoking: 'current', education: 'less_than_hs', income: 'lt2', bmi: 'normal' }, additive: { guns: 'none' } }
  const hazardBefore = profileHazardAtAge(mockModel, { ...edgeProfile, age: 49.9 }, 49.9)
  const hazardAfter = profileHazardAtAge(mockModel, { ...edgeProfile, age: 50.1 }, 50.1)
  const relJump = Math.abs(hazardAfter - hazardBefore) / hazardBefore
  check('hazard does not jump across a band edge (50) when anchorAges is set', relJump < 0.01, `relJump=${(relJump * 100).toFixed(3)}% (smoking has anchorAges=${JSON.stringify(smokingFactor.anchorAges)})`)
}

// --- uncertainty band: high-risk profile's band should widen with age and bracket the point curve ---
{
  const band = survivalCurveWithBand(mockModel, highRisk)
  const last = band[band.length - 1]
  const mid = band[Math.floor(band.length / 2)]
  check('band brackets the point estimate (low <= point <= high)', last.survivalLow <= last.survival + 1e-9 && last.survival <= last.survivalHigh + 1e-9)
  check('band has non-trivial width partway through the horizon', mid.survivalHigh - mid.survivalLow > 0.001, `width=${(mid.survivalHigh - mid.survivalLow).toFixed(4)}`)
}

// --- life expectancy gap matches the direct LE difference, and the identity holds for area = gap ---
{
  const youCurve = survivalCurve(mockModel, highRisk)
  const avgCurve = baselineSurvivalCurve(mockModel, highRisk.sex, highRisk.age)
  const gap = lifeExpectancyGap(youCurve, avgCurve)
  const direct = meanRemainingLifetime(youCurve) - meanRemainingLifetime(avgCurve)
  check('lifeExpectancyGap matches direct LE subtraction', Math.abs(gap - direct) < 1e-9)
  check('high-risk profile has a negative gap vs the population average', gap < 0, `gap=${gap.toFixed(2)}y`)
}

// --- additive lever: a gun owner should show a years cost vs "none", reference-level profiles show ~0 ---
{
  const ownerGap = additiveLeverYears(mockModel, highRisk, 'guns', 'none')
  check('gun ownership costs years vs "none" for an owner profile', ownerGap < 0, `ownerGap=${ownerGap.toFixed(3)}y`)
}

// --- "Not sure" mixture: sits strictly between the best and worst real levels, and is close to the population average ---
{
  const leHealthy = meanRemainingLifetime(survivalCurve(mockModel, healthy))
  const leHighRisk = meanRemainingLifetime(survivalCurve(mockModel, highRisk))
  const leUnsure = meanRemainingLifetime(survivalCurve(mockModel, unsure))
  const leAverage = meanRemainingLifetime(baselineSurvivalCurve(mockModel, unsure.sex, unsure.age))
  check(
    '"not sure" life expectancy sits between the healthy and high-risk profiles',
    leUnsure > leHighRisk && leUnsure < leHealthy,
    `healthy=${leHealthy.toFixed(1)} unsure=${leUnsure.toFixed(1)} highRisk=${leHighRisk.toFixed(1)}`,
  )
  check('"not sure" life expectancy is reasonably close to the population average', Math.abs(leUnsure - leAverage) < 3, `unsure=${leUnsure.toFixed(1)} avg=${leAverage.toFixed(1)}`)

  // notSureCorrection: with every multiplicative factor AND the additive factor on "not sure",
  // profile qx should match baseline qx closely at every age (exactly, given a real correction;
  // within a tolerance here since the mock's correction map is trivially empty/1).
  {
    let worst = 0
    for (let a = unsure.age; a < mockModel.maxAge; a++) {
      const qUnsure = profileQxAtAge(mockModel, unsure, a)
      const qBaseline = mockModel.baseline.qx[unsure.sex][a]
      const relDiff = qBaseline > 0 ? Math.abs(qUnsure - qBaseline) / qBaseline : 0
      worst = Math.max(worst, relDiff)
    }
    check('all-"not sure" profile qx matches baseline qx within 0.5%', worst < 0.005, `worst relative diff=${(worst * 100).toFixed(3)}%`)
  }
  check(
    '"not sure" gun level contributes exactly 0 additive hazard (unlike "none", which has a small negative offset)',
    (() => {
      const withoutGunsSelected: Profile = { ...unsure, additive: {} }
      const a = meanRemainingLifetime(survivalCurve(mockModel, unsure))
      const b = meanRemainingLifetime(survivalCurve(mockModel, withoutGunsSelected))
      return Math.abs(a - b) < 1e-9
    })(),
  )
}

// --- levers never suggest "not sure" as the target level ---
{
  const levers = leverAnalysis(mockModel, highRisk)
  check('no lever recommends switching to "not sure"', levers.every((l) => l.targetLevelId !== 'not_sure'))
}

// --- cause split: lifetime cause probabilities are non-negative and roughly sum to 1 (modulo the documented clamp-at-0 shortfall) ---
{
  const you = causeBreakdown(mockModel, highRisk)
  const avg = averageCauseBreakdown(mockModel, highRisk.sex, highRisk.age)
  const youSum = Object.values(you.lifetime).reduce((a, b) => a + b, 0)
  const avgSum = Object.values(avg.lifetime).reduce((a, b) => a + b, 0)
  let allNonNegative = true
  for (const v of Object.values(you.lifetime)) if (v < -1e-9) allNonNegative = false
  check('cause lifetime probabilities are non-negative', allNonNegative)
  check('cause lifetime probabilities sum close to total lifetime death probability (you)', youSum > 0.85 && youSum <= 1.001, `sum=${youSum.toFixed(3)}`)
  check('cause lifetime probabilities sum close to 1 (average)', avgSum > 0.95 && avgSum <= 1.001, `sum=${avgSum.toFixed(3)}`)

  // A current smoker's respiratory + cancer share of lifetime death probability should exceed the average person's.
  const youRespCancer = you.lifetime.respiratory + you.lifetime.cancer
  const avgRespCancer = avg.lifetime.respiratory + avg.lifetime.cancer
  const youShare = youRespCancer / youSum
  const avgShare = avgRespCancer / avgSum
  check('smoker’s cancer+respiratory lifetime share exceeds the average person’s', youShare > avgShare, `you=${youShare.toFixed(3)} avg=${avgShare.toFixed(3)}`)

  // cause mix by age sums to ~1 at a mid-horizon age (pre-clamp identity; only breaks if a clamp bit at that age)
  const midAge = you.byAge[Math.floor(you.byAge.length / 2)]
  const midSum = Object.values(midAge.shares).reduce((a, b) => a + b, 0)
  check('cause shares at a sample age sum close to 1', midSum > 0.9 && midSum <= 1.001, `age=${midAge.age} sum=${midSum.toFixed(3)}`)
}

console.log('')
if (failures > 0) {
  console.log(`${failures} check(s) FAILED`)
  process.exit(1)
} else {
  console.log('All checks passed')
}
