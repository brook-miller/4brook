// MOCK model. Every number in this file is illustrative, not sourced - it exists
// so the front end has a realistically-shaped model to render while the pipeline
// agents build the real `model.json` from NHIS-LMF microdata and published life
// tables (see odds/docs/PLAN.md). `meta.mock = true` drives the visible
// "Prototype" banner; nothing here should be read as a real estimate.
//
// Baseline qx is generated from a Gompertz-Makeham hazard, hand-tuned only to
// land close to published US period life expectancy at birth (~81 female,
// ~76 male, 2022-2023 NCHS). Factor log hazard ratios are round numbers picked
// to be "the right shape" (smoking >> income > education/BMI, effects shrink
// with age) from the literature cited in PLAN.md, not fit to data. Level ids
// match the real model's planned schema so the app doesn't need to change when
// `model.json` drops in (see src/odds/data/index.ts).

import type { AdditiveFactor, CauseId, CauseModel, Factor, OddsModel, Sex } from '../model/types.ts'

const MAX_AGE = 110
const SEXES: Sex[] = ['female', 'male']

function gompertzMakehamQx(a: number, b: number, lambda: number, maxAge: number): number[] {
  const qx: number[] = []
  for (let age = 0; age <= maxAge; age++) {
    if (age === maxAge) {
      qx.push(1)
      continue
    }
    const h = a * Math.exp(b * age) + lambda
    qx.push(Math.min(1, 1 - Math.exp(-h)))
  }
  return qx
}

// Tuned to e0 ~= 81.4 (female) / ~= 76.0 (male), close to NCHS 2022-2023 US life expectancy.
const FEMALE_QX = gompertzMakehamQx(0.000035, 0.085, 0.0011, MAX_AGE)
const MALE_QX = gompertzMakehamQx(0.000042, 0.088, 0.0015, MAX_AGE)

// Placeholder selection-effect shape: the living population's average relative
// risk drifts below 1 at older ages because higher-risk people have already
// died (frailty/survivor selection). Flat 1.0 through midlife, mild taper after.
function placeholderCalibration(maxAge: number): number[] {
  const out: number[] = []
  for (let age = 0; age <= maxAge; age++) {
    const t = Math.max(0, age - 55) / (maxAge - 55)
    out.push(1 - 0.12 * Math.min(1, t) ** 1.5)
  }
  return out
}

const ln = Math.log
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x))

// Placeholder standard errors for the uncertainty band: a flat 12% of |logHR|
// per level/band, floored at 0.04, since the mock has no real sampling
// variance to draw from. The real model should replace this with fitted se
// from the NHIS-LMF Cox models.
function deriveSE(logHR: Record<Sex, Record<string, number[]>>): Record<Sex, Record<string, number[]>> {
  const out: Record<Sex, Record<string, number[]>> = { female: {}, male: {} }
  for (const sex of SEXES) {
    for (const [levelId, arr] of Object.entries(logHR[sex])) {
      out[sex][levelId] = arr.map((v) => Math.max(0.04, Math.abs(v) * 0.12))
    }
  }
  return out
}

// Builds a factor's `prevalence` field: normalizes a set of per-level weight
// functions (age, sex) -> weight so real levels sum to 1 at every age. "Not
// sure" is never a key here - the engine computes its mixture from these.
function buildPrevalence(maxAge: number, weightFns: Record<string, (age: number, sex: Sex) => number>): Record<Sex, Record<string, number[]>> {
  const levelIds = Object.keys(weightFns)
  const out: Record<Sex, Record<string, number[]>> = { female: {}, male: {} }
  for (const sex of SEXES) {
    for (const id of levelIds) out[sex][id] = new Array(maxAge + 1).fill(0)
    for (let age = 0; age <= maxAge; age++) {
      const weights = levelIds.map((id) => Math.max(0, weightFns[id](age, sex)))
      const total = weights.reduce((s, w) => s + w, 0) || 1
      levelIds.forEach((id, i) => {
        out[sex][id][age] = Number((weights[i] / total).toFixed(6))
      })
    }
  }
  return out
}

const NOT_SURE_LEVEL = { id: 'not_sure', label: 'Not sure', help: 'Uses the population-average risk for people your age and sex.' }

const smoking: Factor = {
  id: 'smoking',
  label: 'Smoking',
  question: 'Do you smoke cigarettes?',
  reference: 'never',
  levels: [
    { id: 'never', label: 'Never smoked' },
    { id: 'current', label: 'Currently smoke' },
    { id: 'former_lt10', label: 'Former, quit < 10 years ago', help: 'Risk is still elevated and falls as time passes.' },
    { id: 'former_10to19', label: 'Former, quit 10–19 years ago' },
    { id: 'former_20plus', label: 'Former, quit 20+ years ago', help: 'Risk has mostly converged to a never-smoker’s.' },
    NOT_SURE_LEVEL,
  ],
  ageBands: [25, 50, 70],
  anchorAges: [35, 60, 85], // person-year-weighted mean age per band (illustrative) - smooths the curve instead of stepping at 50/70
  logHR: {
    female: {
      current: [ln(3.3), ln(2.9), ln(1.9)],
      former_lt10: [ln(2.2), ln(1.9), ln(1.4)],
      former_10to19: [ln(1.5), ln(1.35), ln(1.2)],
      former_20plus: [ln(1.12), ln(1.08), ln(1.03)],
    },
    male: {
      current: [ln(3.5), ln(3.0), ln(2.0)],
      former_lt10: [ln(2.3), ln(2.0), ln(1.45)],
      former_10to19: [ln(1.55), ln(1.4), ln(1.22)],
      former_20plus: [ln(1.12), ln(1.08), ln(1.03)],
    },
  },
  prevalence: buildPrevalence(MAX_AGE, {
    never: (age) => 0.5 + 0.15 * sigmoid((age - 50) / 25),
    current: (age) => 0.28 * Math.exp(-((age - 30) ** 2) / (2 * 20 ** 2)) + 0.05,
    former_lt10: (age) => 0.06 * Math.exp(-((age - 45) ** 2) / (2 * 15 ** 2)) + 0.01,
    former_10to19: (age) => 0.07 * sigmoid((age - 45) / 12),
    former_20plus: (age) => 0.16 * sigmoid((age - 55) / 12),
  }),
  lever: {
    to: { current: 'quit_now' },
    phrase: 'Quit smoking',
    actionable: true,
  },
  source: 'Placeholder shape from Jha et al. NEJM 2013 (mock - not fit)',
  notes:
    'Former-smoker levels are named in rising years-since-quit order; the lever engine walks them to simulate quitting today (former_lt10 for 10 years, then former_10to19, then former_20plus) rather than jumping straight to one level.',
}
smoking.se = deriveSE(smoking.logHR)

const education: Factor = {
  id: 'education',
  label: 'Education',
  question: 'What is your highest level of education?',
  reference: 'less_than_hs',
  levels: [
    { id: 'less_than_hs', label: 'Less than high school' },
    { id: 'hs_ged', label: 'High school diploma or GED' },
    { id: 'some_college', label: 'Some college / associate degree' },
    { id: 'ba_plus', label: "Bachelor's degree or higher" },
    NOT_SURE_LEVEL,
  ],
  ageBands: [25, 65],
  anchorAges: [40, 80], // person-year-weighted mean age per band (illustrative)
  logHR: {
    female: {
      hs_ged: [ln(0.95), ln(0.96)],
      some_college: [ln(0.88), ln(0.9)],
      ba_plus: [ln(0.78), ln(0.84)],
    },
    male: {
      hs_ged: [ln(0.94), ln(0.95)],
      some_college: [ln(0.87), ln(0.89)],
      ba_plus: [ln(0.76), ln(0.83)],
    },
  },
  prevalence: buildPrevalence(MAX_AGE, {
    less_than_hs: (age) => 0.08 + 0.12 * sigmoid((age - 50) / 20),
    hs_ged: () => 0.28,
    some_college: () => 0.29,
    ba_plus: (age) => 0.4 - 0.15 * sigmoid((age - 45) / 20),
  }),
  lever: {
    to: { less_than_hs: 'ba_plus', hs_ged: 'ba_plus', some_college: 'ba_plus' },
    phrase: "Finish a bachelor's degree",
    actionable: false, // a circumstance, not a habit someone can just adopt
  },
  source: 'Placeholder shape from Case & Deaton PNAS 2021/2023 (mock - not fit)',
}
education.se = deriveSE(education.logHR)

const income: Factor = {
  id: 'income',
  label: 'Household income',
  question: "What's your total household income?",
  reference: 'lt2',
  levels: [
    { id: 'lt2', label: 'Under $60k', help: 'Below ~2x the federal poverty line' },
    { id: 'p2to5', label: '$60k–$150k', help: '~2x to 5x the federal poverty line' },
    { id: 'ge5', label: '$150k+', help: 'At or above ~5x the federal poverty line' },
    NOT_SURE_LEVEL,
  ],
  ageBands: [25, 65],
  anchorAges: [40, 80], // person-year-weighted mean age per band (illustrative)
  logHR: {
    female: {
      p2to5: [ln(0.82), ln(0.86)],
      ge5: [ln(0.64), ln(0.71)],
    },
    male: {
      p2to5: [ln(0.81), ln(0.85)],
      ge5: [ln(0.62), ln(0.7)],
    },
  },
  prevalence: buildPrevalence(MAX_AGE, {
    lt2: (age) => 0.28 + 0.12 * Math.exp(-((age - 78) ** 2) / (2 * 18 ** 2)) + 0.05 * Math.exp(-((age - 20) ** 2) / (2 * 8 ** 2)),
    p2to5: () => 0.45,
    ge5: (age) => 0.15 + 0.15 * Math.exp(-((age - 50) ** 2) / (2 * 18 ** 2)),
  }),
  lever: {
    to: { lt2: 'ge5', p2to5: 'ge5' },
    phrase: 'Increase household income',
    actionable: false, // a circumstance, not a habit someone can just adopt
  },
  source: 'Placeholder shape from Chetty et al. JAMA 2016 (mock - not fit; mutually adjusted so the effect is smaller than the raw top-vs-bottom gap)',
  notes: '"Under $60k" / "$60k–$150k" / "$150k+" approximate <2x / 2–5x / >=5x the federal poverty line for a family of 4, the income proxy available in NHIS-LMF - not literal dollar cutoffs.',
}
income.se = deriveSE(income.logHR)

const bmi: Factor = {
  id: 'bmi',
  label: 'Body mass index',
  question: "What's your BMI band?",
  reference: 'normal',
  levels: [
    { id: 'underweight', label: 'Underweight', help: 'BMI under 18.5' },
    { id: 'normal', label: 'Normal', help: 'BMI 18.5–24.9' },
    { id: 'overweight', label: 'Overweight', help: 'BMI 25–29.9' },
    { id: 'obese1', label: 'Obese I', help: 'BMI 30–34.9' },
    { id: 'obese2', label: 'Obese II+', help: 'BMI 35 and above' },
    NOT_SURE_LEVEL,
  ],
  ageBands: [25, 65],
  anchorAges: [40, 80], // person-year-weighted mean age per band (illustrative)
  logHR: {
    female: {
      underweight: [ln(1.35), ln(1.25)],
      overweight: [ln(1.05), ln(1.03)],
      obese1: [ln(1.2), ln(1.12)],
      obese2: [ln(1.55), ln(1.35)],
    },
    male: {
      underweight: [ln(1.4), ln(1.3)],
      overweight: [ln(1.04), ln(1.02)],
      obese1: [ln(1.22), ln(1.14)],
      obese2: [ln(1.6), ln(1.4)],
    },
  },
  prevalence: buildPrevalence(MAX_AGE, {
    underweight: (age) => 0.03 * Math.exp(-((age - 75) ** 2) / (2 * 15 ** 2)) + 0.015,
    normal: (age) => 0.4 - 0.15 * sigmoid((age - 45) / 15),
    overweight: () => 0.33,
    obese1: (age) => 0.13 + 0.06 * Math.exp(-((age - 55) ** 2) / (2 * 20 ** 2)),
    obese2: (age) => 0.08 + 0.07 * Math.exp(-((age - 55) ** 2) / (2 * 20 ** 2)),
  }),
  lever: {
    to: { underweight: 'normal', overweight: 'normal', obese1: 'normal', obese2: 'normal' },
    phrase: 'Move toward a normal BMI',
    actionable: true,
  },
  source: 'Placeholder U-shaped BMI-mortality curve (mock - not fit; NHANES-style bands)',
  notes: 'Optional v1 factor. The BMI-mortality relationship is U-shaped and debated ("obesity paradox"); treat this more cautiously than smoking/education/income.',
}
bmi.se = deriveSE(bmi.logHR)

// Main calibration: E[RR(X,a)] among the living. Built here as the product,
// across the four multiplicative factors, of each factor's own
// prevalence-weighted mixture RR (the same "not sure" mixture the engine
// computes) - i.e. constructed under an independence assumption, since that's
// the only information this mock has. This is what makes the trivial (empty)
// notSureCorrection below correct: with every factor "not sure", the engine's
// RR is exactly this same product, so it exactly cancels calibration and the
// profile reduces to the baseline curve. A real model's calibration comes from
// the true joint distribution instead, which is why it also ships a non-trivial
// notSureCorrection to correct for the factors' real-world correlation.
// Mirrors engine.ts's interpolateByAge exactly (anchor-smoothed when anchorAges
// is set, else the ageBands step function) - this has to match the engine's own
// lookup or the "all not sure = baseline exactly" identity drifts again.
function interpolateByAgeForCalibration(ageBands: number[], anchorAges: number[] | undefined, values: number[], age: number): number {
  if (!values || values.length === 0) return 0
  if (!anchorAges || anchorAges.length !== values.length) {
    let bandIdx = 0
    for (let i = 0; i < ageBands.length; i++) {
      if (age >= ageBands[i]) bandIdx = i
      else break
    }
    return values[Math.min(bandIdx, values.length - 1)] ?? 0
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

function factorMixtureRR(factor: Factor, sex: Sex, age: number): number {
  const prevBySex = factor.prevalence[sex]
  let rr = 0
  let totalPrev = 0
  for (const level of factor.levels) {
    if (level.id === 'not_sure') continue
    const prevArr = prevBySex[level.id]
    if (!prevArr || prevArr.length === 0) continue
    const p = prevArr[Math.min(age, prevArr.length - 1)] ?? 0
    if (p <= 0) continue
    let logHR = 0
    if (level.id !== factor.reference) {
      const arr = factor.logHR[sex][level.id]
      if (arr && arr.length > 0) logHR = interpolateByAgeForCalibration(factor.ageBands, factor.anchorAges, arr, age)
    }
    rr += p * Math.exp(logHR)
    totalPrev += p
  }
  return totalPrev > 0 ? rr / totalPrev : 1
}

function buildMainCalibration(factors: Factor[], maxAge: number): Record<Sex, number[]> {
  const out: Record<Sex, number[]> = { female: [], male: [] }
  for (const sex of SEXES) {
    for (let age = 0; age <= maxAge; age++) {
      let product = 1
      for (const factor of factors) product *= factorMixtureRR(factor, sex, age)
      out[sex][age] = Number(product.toFixed(6))
    }
  }
  return out
}

const CALIBRATION = buildMainCalibration([smoking, education, income, bmi], MAX_AGE)

// Additive: cause-specific (firearm suicide + homicide) excess annual hazard.
// Population-weighted mean ~0 at every age assuming ~30% "handgun_owner" prevalence:
// 0.3 * ownerDelta + 0.7 * noneDelta = 0, so noneDelta = -(3/7) * ownerDelta.
function gunOwnerDelta(maxAge: number, sex: Sex): number[] {
  const out: number[] = []
  for (let age = 0; age <= maxAge; age++) {
    // Two humps: elevated young-adult suicide risk, and elevated late-life risk;
    // lower in the middle. Absolute deltas are small (annual hazard units) and
    // higher for men, reflecting higher baseline firearm suicide rates even
    // though Studdert et al. 2020 report a larger *relative* HR for women.
    const youngHump = Math.exp(-((age - 27) ** 2) / (2 * 10 ** 2))
    const lateHump = Math.exp(-((age - 78) ** 2) / (2 * 14 ** 2))
    const shape = 0.6 * youngHump + 0.8 * lateHump + 0.15
    const scale = sex === 'male' ? 0.0022 : 0.0006
    out.push(Number((shape * scale).toFixed(6)))
  }
  return out
}

function scaleArray(arr: number[], factor: number): number[] {
  return arr.map((v) => Number((v * factor).toFixed(6)))
}

const gunOwnerDeltaFemale = gunOwnerDelta(MAX_AGE, 'female')
const gunOwnerDeltaMale = gunOwnerDelta(MAX_AGE, 'male')

const guns: AdditiveFactor = {
  id: 'guns',
  label: 'Gun in the home',
  question: 'Is there a handgun in your home?',
  levels: [
    { id: 'none', label: 'No gun in the home' },
    { id: 'handgun_owner', label: 'Own a handgun', help: 'Modeled as cause-specific excess risk (firearm suicide + homicide), not all-cause.' },
    { id: 'not_sure', label: 'Not sure', help: 'Uses no additional risk (population average by construction).' },
  ],
  delta: {
    female: {
      none: scaleArray(gunOwnerDeltaFemale, -3 / 7),
      handgun_owner: gunOwnerDeltaFemale,
    },
    male: {
      none: scaleArray(gunOwnerDeltaMale, -3 / 7),
      handgun_owner: gunOwnerDeltaMale,
    },
  },
  lever: {
    to: { handgun_owner: 'none' },
    phrase: "Don't keep a handgun",
    actionable: true,
  },
  source: 'Placeholder shape from Studdert et al. NEJM 2020 / Annals of Internal Medicine 2022 (mock - not fit)',
  notes: 'Cause-specific: covers firearm suicide and homicide only, not all-cause mortality. Excludes hunting rifles/shotguns owned without a handgun. "Not sure" is treated as 0 excess risk (the engine special-cases it for every additive factor), not a prevalence-weighted mixture.',
}

// --- Cause of death split ---
// NHIS-LMF UCOD_LEADING gives heart, cancer, CLRD (-> respiratory), unintentional
// injury, stroke, Alzheimer's, diabetes, and "other" (flu/pneumonia, kidney,
// residual). Suicide and homicide sit in that residual in NHIS-LMF, so this mock
// carries them as their own bucket with a placeholder age/sex shape and borrows
// the "other" cause's HR multipliers, per PLAN.md's cause-split note.

const CAUSE_IDS: CauseId[] = ['heart', 'cancer', 'respiratory', 'stroke', 'alzheimers', 'diabetes', 'unintentional_injury', 'suicide_homicide', 'other']

const CAUSE_LABELS: Record<CauseId, string> = {
  heart: 'Heart disease',
  cancer: 'Cancer',
  respiratory: 'Respiratory disease',
  stroke: 'Stroke',
  alzheimers: "Alzheimer's",
  diabetes: 'Diabetes',
  unintentional_injury: 'Unintentional injury',
  suicide_homicide: 'Suicide & homicide',
  other: 'Other causes',
}

// Unnormalized age/sex weight shapes - normalized to sum to 1 per age below.
// Not fit to data: smooth logistic/gaussian shapes picked to look like the real
// age pattern (heart and Alzheimer's rise late; injury and suicide/homicide
// skew young; cancer humps in late-middle age).
const CAUSE_WEIGHT_FNS: Record<CauseId, (age: number, sex: Sex) => number> = {
  heart: (age) => 0.04 + 0.34 / (1 + Math.exp(-(age - 60) / 10)),
  cancer: (age) => 0.05 + 0.3 * Math.exp(-((age - 62) ** 2) / (2 * 28 ** 2)),
  respiratory: (age) => 0.02 + 0.1 / (1 + Math.exp(-(age - 68) / 9)),
  stroke: (age) => 0.01 + 0.08 / (1 + Math.exp(-(age - 74) / 9)),
  alzheimers: (age) => 0.16 / (1 + Math.exp(-(age - 83) / 6)),
  diabetes: (age) => 0.05 * Math.exp(-((age - 60) ** 2) / (2 * 22 ** 2)),
  unintentional_injury: (age, sex) => (0.55 * Math.exp(-age / 22) + 0.025) * (sex === 'male' ? 1.6 : 1),
  suicide_homicide: (age, sex) => (0.1 * Math.exp(-((age - 28) ** 2) / (2 * 16 ** 2)) + 0.01) * (sex === 'male' ? 2.0 : 1),
  other: () => 0.15,
}

function buildCauseShare(maxAge: number): Record<Sex, Record<CauseId, number[]>> {
  const out = { female: {}, male: {} } as Record<Sex, Record<CauseId, number[]>>
  for (const sex of SEXES) {
    for (const id of CAUSE_IDS) out[sex][id] = new Array(maxAge + 1).fill(0)
    for (let age = 0; age <= maxAge; age++) {
      const weights = CAUSE_IDS.map((id) => Math.max(0, CAUSE_WEIGHT_FNS[id](age, sex)))
      const total = weights.reduce((a, b) => a + b, 0) || 1
      CAUSE_IDS.forEach((id, i) => {
        out[sex][id][age] = Number((weights[i] / total).toFixed(6))
      })
    }
  }
  return out
}

function scaleFactorLogHR(factor: Factor, mult: number): Record<Sex, Record<string, number[]>> {
  const out: Record<Sex, Record<string, number[]>> = { female: {}, male: {} }
  for (const sex of SEXES) {
    for (const [levelId, arr] of Object.entries(factor.logHR[sex])) {
      out[sex][levelId] = arr.map((v) => Number((v * mult).toFixed(6)))
    }
  }
  return out
}

// How much of each factor's overall effect concentrates in each cause - e.g.
// smoking hits respiratory disease and cancer hardest; income/education have a
// steeper gradient on injury and suicide/homicide than on cancer or Alzheimer's;
// BMI concentrates in heart disease, diabetes, and stroke.
const SMOKING_CAUSE_MULT: Record<CauseId, number> = { heart: 1.1, cancer: 1.8, respiratory: 3.0, stroke: 1.1, alzheimers: 0.2, diabetes: 0.3, unintentional_injury: 0.3, suicide_homicide: 0.2, other: 0.5 }
const EDUCATION_CAUSE_MULT: Record<CauseId, number> = { heart: 1.1, cancer: 0.6, respiratory: 1.0, stroke: 1.0, alzheimers: 0.5, diabetes: 1.1, unintentional_injury: 1.4, suicide_homicide: 1.3, other: 0.9 }
const INCOME_CAUSE_MULT: Record<CauseId, number> = { heart: 1.2, cancer: 0.6, respiratory: 0.9, stroke: 1.0, alzheimers: 0.5, diabetes: 1.1, unintentional_injury: 1.5, suicide_homicide: 1.4, other: 0.9 }
const BMI_CAUSE_MULT: Record<CauseId, number> = { heart: 1.6, cancer: 0.5, respiratory: 0.4, stroke: 1.4, alzheimers: 0.4, diabetes: 2.2, unintentional_injury: 0.3, suicide_homicide: 0.2, other: 0.6 }

function buildCauseLogHR(): CauseModel['logHR'] {
  const out = {} as CauseModel['logHR']
  for (const causeId of CAUSE_IDS) {
    out[causeId] = {
      smoking: scaleFactorLogHR(smoking, SMOKING_CAUSE_MULT[causeId]),
      education: scaleFactorLogHR(education, EDUCATION_CAUSE_MULT[causeId]),
      income: scaleFactorLogHR(income, INCOME_CAUSE_MULT[causeId]),
      bmi: scaleFactorLogHR(bmi, BMI_CAUSE_MULT[causeId]),
    }
  }
  return out
}

function buildCauseCalibration(maxAge: number): Record<CauseId, Record<Sex, number[]>> {
  const out = {} as Record<CauseId, Record<Sex, number[]>>
  for (const id of CAUSE_IDS) {
    out[id] = { female: placeholderCalibration(maxAge), male: placeholderCalibration(maxAge) }
  }
  return out
}

const causes: CauseModel = {
  source:
    "Placeholder cause-of-death shares and cause-specific HRs (mock - not fit). The real model uses NHIS-LMF UCOD_LEADING (heart, cancer, CLRD, unintentional injury, stroke, Alzheimer's, diabetes, other) plus an NCHS-derived suicide/homicide share, per PLAN.md's cause-split note.",
  list: CAUSE_IDS.map((id) => ({ id, label: CAUSE_LABELS[id] })),
  share: buildCauseShare(MAX_AGE),
  logHR: buildCauseLogHR(),
  calibration: buildCauseCalibration(MAX_AGE),
  additiveCause: { guns: 'suicide_homicide' },
}

export const mockModel: OddsModel = {
  meta: {
    version: 'mock-0.2',
    generated: '2026-09-24',
    mock: true,
    notes: [
      'Prototype data. Baseline mortality is a hand-tuned Gompertz-Makeham curve, not the NCHS life table.',
      'Factor hazard ratios are illustrative, sized from the literature cited in PLAN.md but not fit to NHIS-LMF microdata.',
      'Calibration is a placeholder taper, not measured from the living population.',
      'Cause-of-death shares and cause-specific hazard ratios are placeholder shapes, not fit to NHIS-LMF UCOD_LEADING.',
      'Prevalence (which powers "Not sure") is a smooth placeholder shape, not tabulated from NHIS.',
      'Replace via src/odds/data/index.ts once odds/pipeline/out/model.json exists.',
    ],
    sources: [
      {
        id: 'nchs-life-tables',
        label: 'NCHS U.S. Life Tables',
        url: 'https://www.cdc.gov/nchs/products/life_tables.htm',
        usedFor: 'Baseline annual death probability (qx) by age and sex',
      },
      {
        id: 'nchs-lmf',
        label: 'NCHS National Death Index / Linked Mortality Files',
        url: 'https://www.cdc.gov/nchs/data-linkage/mortality.htm',
        usedFor: 'Links NHIS survey respondents to death records so factor effects can be estimated with real follow-up',
      },
      {
        id: 'nhis',
        label: 'NHIS public-use survey data',
        url: 'https://www.cdc.gov/nchs/nhis/index.htm',
        usedFor: 'Smoking, education, household income, and BMI for the mutually adjusted model, plus level prevalence for "Not sure"',
      },
      {
        id: 'nchs-deaths',
        label: 'NCHS final mortality data by underlying cause of death',
        url: 'https://www.cdc.gov/nchs/nvss/deaths.htm',
        usedFor: 'Population share of deaths by cause, by age and sex',
      },
      {
        id: 'studdert-2020',
        label: 'Studdert et al., "Handgun Ownership and Suicide in California," NEJM 2020',
        url: 'https://pubmed.ncbi.nlm.nih.gov/?term=Studdert+handgun+ownership+suicide+California+2020',
        usedFor: 'Gun ownership excess suicide hazard (California cohort of handgun owners)',
      },
      {
        id: 'studdert-2022',
        label: 'Studdert et al., "Homicide Deaths Among Adult Cohabitants of Handgun Owners," Annals of Internal Medicine 2022',
        url: 'https://pubmed.ncbi.nlm.nih.gov/?term=Studdert+homicide+cohabitants+handgun+owners+2022',
        usedFor: 'Gun ownership excess homicide hazard',
      },
      {
        id: 'jha-2013',
        label: 'Jha et al., "21st-Century Hazards of Smoking and Benefits of Cessation," NEJM 2013',
        url: 'https://pubmed.ncbi.nlm.nih.gov/?term=Jha+21st+century+hazards+smoking+cessation+2013',
        usedFor: 'Benchmark for the smoking hazard ratio and years of life lost',
      },
      {
        id: 'chetty-2016',
        label: 'Chetty et al., "The Association Between Income and Life Expectancy in the United States," JAMA 2016 / Opportunity Insights',
        url: 'https://opportunityinsights.org/paper/lifeexpectancy/',
        usedFor: 'Benchmark for the income-mortality gradient',
      },
      {
        id: 'case-deaton',
        label: 'Case & Deaton, education and adult life expectancy, PNAS',
        url: 'https://pubmed.ncbi.nlm.nih.gov/?term=Case+Deaton+education+life+expectancy+PNAS',
        usedFor: "Benchmark for the bachelor's-degree life expectancy gap",
      },
      {
        id: 'pew-guns',
        label: 'Pew Research Center, gun ownership survey data',
        url: 'https://www.pewresearch.org/topic/politics-policy/guns/',
        usedFor: 'Handgun ownership prevalence, used to back out the "no gun" additive offset',
      },
    ],
  },
  maxAge: MAX_AGE,
  baseline: {
    source: 'Mock Gompertz-Makeham curve (placeholder for NCHS U.S. Life Tables)',
    qx: { female: FEMALE_QX, male: MALE_QX },
  },
  factors: [smoking, education, income, bmi],
  calibration: CALIBRATION,
  additive: [guns],
  causes,
  // Trivial: an empty map means every key falls back to the engine's default of
  // 1 (no correction). The mock's per-factor prevalence was generated
  // independently per factor (no modeled correlation), so there's no real
  // cross-factor correction to encode here; the real pipeline should compute
  // this from the joint distribution so "all not sure" exactly reproduces the
  // average-person curve.
  notSureCorrection: { female: {}, male: {} },
}
