// Turns a Profile into an ordered list of sentence "parts" - plain text plus
// one slot per variable (sex, age, each factor, each additive factor) - which
// the page renders as a sentence of chips:
//   "I'm a woman aged 42. I smoke, finished high school or a GED, have a
//    household income under $60k and a BMI of 18.5-25, don't exercise, have
//    never been a drinker, and don't own a handgun."
// "I" appears once per sentence: every factor phrase is a verb phrase that
// shares the second sentence's subject. The join punctuation (commas, "and",
// the final period) is decided here.
//
// Usage:
//   const parts = buildSentenceParts(model, profile, { leverColors })
//
// Unknown factors/levels never crash the sentence: a factor id this module
// doesn't recognize (e.g. a new one the pipeline ships later) falls back to a
// single "{factor.label}: {level.label}" clause/option instead of natural
// grammar, so the page stays correct (if a little flatter) without a code change.

import type { Profile } from '../model/engine.ts'
import type { OddsModel } from '../model/types.ts'
import { MAX_AGE, MIN_AGE } from '../state/useProfileState.ts'

export type SentenceSlotKind = 'sex' | 'age' | 'factor' | 'additive'

export interface SentenceOption {
  value: string // level id ('female'/'male' for sex, the age as a string for age)
  label: string // the words that appear in the dropdown / in the sentence once selected
}

export interface SentenceSlotPart {
  type: 'slot'
  id: string // 'sex' | 'age' | factor.id | additive.id - what to hand setFactorLevel/setAdditiveLevel
  slotKind: SentenceSlotKind
  value: string // current level id (age as a string)
  options: SentenceOption[]
  /** Human label for this variable ("Sex", "Age", or the factor/additive's own `.label`) - for an accessible name on the control, since the in-sentence phrase itself reads naturally rather than naming the variable (e.g. the smoking slot's selected text is "smoke", not "Smoking: current"). */
  fieldLabel: string
  /** Set when this variable is the active Change #1/#2 lever, matching that line's chart color - render as a subtle underline so the sentence and chart visibly connect. */
  leverColor?: string
}

export interface SentenceTextPart {
  type: 'text'
  text: string
}

export type SentencePart = SentenceTextPart | SentenceSlotPart

export interface BuildSentenceOptions {
  /** factor/additive id -> chart line color, for whichever is currently Change #1/#2 (e.g. `{ [change1Lever.id]: CHANGE1_COLOR, [change2Lever.id]: CHANGE2_COLOR }`). */
  leverColors?: Partial<Record<string, string>>
  minAge?: number
  maxAge?: number
}

const SEX_LABELS: Record<Profile['sex'], string> = { female: 'woman', male: 'man' }

const SMOKING_PHRASES: Record<string, string> = {
  never: 'have never smoked',
  current: 'smoke',
  former_lt10: 'quit smoking less than 10 years ago',
  former_10to19: 'quit smoking 10-19 years ago',
  former_20plus: 'quit smoking 20+ years ago',
  not_sure: 'would rather not say whether I smoke',
}

const EDUCATION_PHRASES: Record<string, string> = {
  less_than_hs: "didn't finish high school",
  hs_ged: 'finished high school or a GED',
  some_college: 'went to some college',
  ba_plus: "have a bachelor's degree or more",
  not_sure: 'would rather not say how far I went in school',
}

// Income and BMI phrases carry their own preposition so they read after
// "have a household income ..." / "and a BMI ...".
const INCOME_PHRASES: Record<string, string> = {
  lt2: 'under $60k',
  p2to5: 'of $60k-$150k',
  ge5: 'over $150k',
  not_sure: "I'd rather not share",
}

const BMI_PHRASES: Record<string, string> = {
  underweight: 'under 18.5',
  normal: 'of 18.5-25',
  overweight: 'of 25-30',
  obese1: 'of 30-35',
  obese2: 'over 35',
  not_sure: "I don't know",
}

const EXERCISE_PHRASES: Record<string, string> = {
  inactive: "don't exercise",
  some: 'exercise under 150 minutes a week',
  aerobic: 'exercise 150+ minutes a week',
  aerobic_strength: 'exercise 150+ minutes a week plus strength training',
  not_sure: 'am not sure how much I exercise',
}

const ALCOHOL_PHRASES: Record<string, string> = {
  never: 'have never been a drinker',
  former: 'used to drink',
  light: 'drink lightly',
  moderate: 'drink moderately',
  heavy: 'drink heavily',
  not_sure: 'would rather not say how much I drink',
}

const GUN_PHRASES: Record<string, string> = {
  none: "don't own",
  handgun_owner: 'own',
  not_sure: 'would rather not say whether I own',
}

interface ClauseTemplate {
  prefix: string
  suffix?: string
  phrases: Record<string, string>
  /** Set on a clause that the next clause may join ("have a household income X and a BMI Y") instead of starting a new list item. */
  mergesNext?: boolean
  /** Prefix used when this clause joins the previous `mergesNext` clause. */
  mergedPrefix?: string
}

// Keyed by Factor.id / AdditiveFactor.id from model.json. A factor id not
// listed here (new pipeline factor) falls through to the generic
// "{factor.label}: {level.label}" clause in `fallbackClause` below.
const FACTOR_TEMPLATES: Record<string, ClauseTemplate> = {
  smoking: { prefix: '', phrases: SMOKING_PHRASES },
  education: { prefix: '', phrases: EDUCATION_PHRASES },
  income: { prefix: 'have a household income ', phrases: INCOME_PHRASES, mergesNext: true },
  bmi: { prefix: 'have a BMI ', mergedPrefix: ' and a BMI ', phrases: BMI_PHRASES },
  exercise: { prefix: '', phrases: EXERCISE_PHRASES },
  alcohol: { prefix: '', phrases: ALCOHOL_PHRASES },
}

const ADDITIVE_TEMPLATES: Record<string, ClauseTemplate> = {
  gun: { prefix: '', suffix: ' a handgun', phrases: GUN_PHRASES },
}

interface FactorLike {
  id: string
  label: string
  levels: { id: string; label: string }[]
}

function sexAgeClause(profile: Profile, minAge: number, maxAge: number, leverColors: Partial<Record<string, string>>): SentencePart[] {
  const ageOptions: SentenceOption[] = []
  for (let a = minAge; a <= maxAge; a++) ageOptions.push({ value: String(a), label: String(a) })
  return [
    { type: 'text', text: "I'm a " },
    {
      type: 'slot',
      id: 'sex',
      slotKind: 'sex',
      value: profile.sex,
      options: [
        { value: 'female', label: SEX_LABELS.female },
        { value: 'male', label: SEX_LABELS.male },
      ],
      fieldLabel: 'Sex',
      leverColor: leverColors.sex,
    },
    { type: 'text', text: ' aged ' },
    { type: 'slot', id: 'age', slotKind: 'age', value: String(profile.age), options: ageOptions, fieldLabel: 'Age', leverColor: leverColors.age },
  ]
}

function templatedClause(factor: FactorLike, currentLevelId: string, slotKind: SentenceSlotKind, template: ClauseTemplate, leverColor: string | undefined, merged: boolean): SentencePart[] {
  const options = factor.levels.map((l) => ({ value: l.id, label: template.phrases[l.id] ?? `${factor.label}: ${l.label}` }))
  const prefix = merged && template.mergedPrefix !== undefined ? template.mergedPrefix : template.prefix
  const parts: SentencePart[] = []
  if (prefix) parts.push({ type: 'text', text: prefix })
  parts.push({ type: 'slot', id: factor.id, slotKind, value: currentLevelId, options, fieldLabel: factor.label, leverColor })
  if (template.suffix) parts.push({ type: 'text', text: template.suffix })
  return parts
}

/** Whole factor is unrecognized: no natural-language template, so every option (and the clause itself) is self-labeling. */
function fallbackClause(factor: FactorLike, currentLevelId: string, slotKind: SentenceSlotKind, leverColor: string | undefined): SentencePart[] {
  const options = factor.levels.map((l) => ({ value: l.id, label: `${factor.label}: ${l.label}` }))
  return [{ type: 'slot', id: factor.id, slotKind, value: currentLevelId, options, fieldLabel: factor.label, leverColor }]
}

/** "a, b, and c" list of verb phrases, ending in a period. */
function joinList(clauses: SentencePart[][]): SentencePart[] {
  const result: SentencePart[] = []
  clauses.forEach((clause, i) => {
    if (i > 0) {
      const isLast = i === clauses.length - 1
      result.push({ type: 'text', text: isLast ? (clauses.length === 2 ? ' and ' : ', and ') : ', ' })
    }
    result.push(...clause)
  })
  result.push({ type: 'text', text: '.' })
  return result
}

/** Ordered sentence parts for the whole profile: "I'm a woman aged 42. I smoke, ..., and don't own a handgun." Iterates `model.factors`/`model.additive` generically (not a hardcoded list) so a new pipeline factor renders (via the fallback clause) instead of being silently dropped or crashing. */
export function buildSentenceParts(model: OddsModel, profile: Profile, options: BuildSentenceOptions = {}): SentencePart[] {
  const leverColors = options.leverColors ?? {}
  const minAge = options.minAge ?? MIN_AGE
  const maxAge = options.maxAge ?? MAX_AGE

  const clauses: SentencePart[][] = []
  let previousMergesNext = false

  const addClause = (item: FactorLike, currentLevelId: string, slotKind: SentenceSlotKind, template: ClauseTemplate | undefined) => {
    const color = leverColors[item.id]
    if (!template) {
      clauses.push(fallbackClause(item, currentLevelId, slotKind, color))
      previousMergesNext = false
      return
    }
    const merge = previousMergesNext && template.mergedPrefix !== undefined
    const clause = templatedClause(item, currentLevelId, slotKind, template, color, merge)
    if (merge) clauses[clauses.length - 1].push(...clause)
    else clauses.push(clause)
    previousMergesNext = !merge && !!template.mergesNext
  }

  for (const factor of model.factors) {
    addClause(factor, profile.factors[factor.id] ?? factor.reference, 'factor', FACTOR_TEMPLATES[factor.id])
  }
  for (const additive of model.additive) {
    addClause(additive, profile.additive[additive.id] ?? additive.levels[0]?.id ?? '', 'additive', ADDITIVE_TEMPLATES[additive.id])
  }

  const parts: SentencePart[] = [...sexAgeClause(profile, minAge, maxAge, leverColors), { type: 'text', text: '.' }]
  if (clauses.length > 0) parts.push({ type: 'text', text: ' I ' }, ...joinList(clauses))
  return parts
}

export interface SentenceHandlers {
  setSex: (sex: Profile['sex']) => void
  setAge: (age: number) => void
  setFactorLevel: (factorId: string, levelId: string) => void
  setAdditiveLevel: (additiveId: string, levelId: string) => void
}

/** Routes a slot's new value back to the right `useProfileState` setter - so a variant's `<select onChange>` can just be `(e) => applySentenceChange(slot, e.target.value, handlers)` instead of a per-variant switch statement. */
export function applySentenceChange(slot: SentenceSlotPart, value: string, handlers: SentenceHandlers): void {
  switch (slot.slotKind) {
    case 'sex':
      handlers.setSex(value as Profile['sex'])
      return
    case 'age':
      handlers.setAge(Number(value))
      return
    case 'factor':
      handlers.setFactorLevel(slot.id, value)
      return
    case 'additive':
      handlers.setAdditiveLevel(slot.id, value)
      return
  }
}
