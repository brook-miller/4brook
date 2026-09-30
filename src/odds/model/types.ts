// Model contract shared by the data pipeline and this app.
// Kept verbatim from odds/docs/PLAN.md "Model contract" - do not diverge without
// updating the plan, since the pipeline agents build `model.json` against this shape.

export type Sex = 'female' | 'male'

export interface OddsModel {
  meta: {
    version: string
    generated: string
    mock: boolean
    notes: string[]
    sources: { id: string; label: string; url: string; usedFor: string }[] // rendered as the source links below the footer notes
  }
  maxAge: number // last age index, e.g. 110
  baseline: {
    source: string // e.g. "NCHS U.S. Life Tables, 2023"
    qx: Record<Sex, number[]> // annual death prob at exact age 0..maxAge; qx[maxAge] = 1
  }
  factors: Factor[] // multiplicative, from the mutually adjusted cohort model
  calibration: Record<Sex, number[]> // E[RR(X, age)] among people alive at each age (index = age)
  additive: AdditiveFactor[] // e.g. gun ownership: excess annual hazard, population-weighted mean 0
  causes: CauseModel // splits each age's deaths by cause; does not change the all-cause curve
  notSureCorrection: Record<Sex, Record<string, number[]>> // key = 2+ "not_sure" factor ids, sorted and joined by "+"; multiplies the all-cause RR to correct for cross-factor correlation the independent per-factor mixture misses. Missing key = 1 (no correction).
  benchmarks?: Benchmark[] // published numbers to validate against
}

export type CauseId =
  | 'heart'
  | 'cancer'
  | 'respiratory'
  | 'stroke'
  | 'alzheimers'
  | 'diabetes'
  | 'unintentional_injury'
  | 'suicide_homicide'
  | 'other'

export interface CauseModel {
  source: string
  list: { id: CauseId; label: string }[]
  share: Record<Sex, Record<CauseId, number[]>> // population share of deaths by cause, index = age; sums to 1 per age
  logHR: Record<CauseId, Record<string, Record<Sex, Record<string, number[]>>>> // [cause][factorId][sex][levelId][band]
  calibration: Record<CauseId, Record<Sex, number[]>> // E[RR_c(X, age)] among the living, index = age
  additiveCause: Record<string, CauseId> // additive factor id -> cause it adds to, e.g. { guns: 'suicide_homicide' }
}

export interface Factor {
  id: string
  label: string
  question: string
  reference: string // level id whose logHR is 0
  levels: { id: string; label: string; help?: string }[]
  ageBands: number[] // band lower bounds, e.g. [25, 65, 80]
  anchorAges?: number[] // one per band (person-year-weighted mean age in the band); when present, logHR (all-cause and
  // cause-specific) and se are linearly interpolated between anchors by age, flat outside, instead of stepping at
  // ageBands - avoids kinks at band edges. Falls back to the ageBands step function when absent/mismatched.
  logHR: Record<Sex, Record<string, number[]>> // [sex][levelId][bandIndex]
  se?: Record<Sex, Record<string, number[]>>
  prevalence: Record<Sex, Record<string, number[]>> // share of the living population at each level, index = age (NHIS); powers "Not sure"
  lever?: Lever // which changes the page may suggest for this factor (absent = no suggestions)
  source: string
  notes?: string
}
// "Not sure" / skip (level id "not_sure", valid on every Factor and AdditiveFactor):
// for a multiplicative factor, RR_f(a) = sum over real levels of prevalence(level,a) * exp(logHR(level,a))
// (same mixture for a cause's logHR table); for an additive factor, "Not sure" = delta 0.

// Data-driven "changes that move your odds" (round 3). `to[fromLevel]` = target
// level; only listed from-levels get a suggestion. Special target 'quit_now'
// (smoking only): current smoker -> former_lt10 for 10 years, then
// former_10to19, then former_20plus. Never a mapping that isn't a real
// improvement (e.g. normal -> overweight BMI, or anything -> "start drinking").
export interface Lever {
  to: Record<string, string>
  phrase: string // short imperative for the chart legend, e.g. "Quit smoking", "Exercise 150+ min a week"
  actionable: boolean // false for education/income: shown, but marked as a circumstance rather than a habit
}

export interface AdditiveFactor {
  id: string
  label: string
  question: string
  levels: { id: string; label: string; help?: string }[]
  delta: Record<Sex, Record<string, number[]>> // excess annual hazard vs population average, index = age
  lever?: Lever // e.g. gun: { to: { handgun_owner: 'none' }, phrase: "Don't keep a handgun", actionable: true }
  source: string
  notes?: string
}

export interface Benchmark {
  id: string
  description: string
  value: number
  source: string
}
