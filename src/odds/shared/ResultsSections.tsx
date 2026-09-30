// Everything that renders below the main chart, in the original /odds/ order:
// headline numbers -> icon array -> levers list -> cause bars -> cause stacked
// area -> methods -> footer (+ data sources). `<ResultsSections>` renders the
// whole stack; each piece is also exported individually (`HeadlineSection`,
// `IconArraySection`, ...) so a variant can reorder/omit/interleave them with
// its own markup instead of taking the bundle wholesale.
//
// Every section takes `results: OddsResults` (from `useOddsResults`) and reads
// `model` itself (the single `data/index.ts` import), so the only extra prop
// any of them need is `onHorizonChange` for the icon-array's age slider -
// that's UI state `useProfileState` owns (`setHorizonAge`), not part of
// `OddsResults`.

import { model } from '../data/index.ts'
import type { OddsResults } from './useOddsResults.ts'
import { AVERAGE_COLOR, CAUSE_COLORS, CHANGE1_COLOR, CHANGE2_COLOR, YOU_COLOR } from './useOddsResults.ts'
import { HeadlineStats } from '../components/HeadlineStats.tsx'
import { IconArray } from '../components/IconArray.tsx'
import { Levers } from '../components/Levers.tsx'
import { CauseCompareBars } from '../components/CauseCompareBars.tsx'
import { CauseStackedArea } from '../components/CauseStackedArea.tsx'
import { Methods } from '../components/Methods.tsx'
import { OddsFooter } from '../components/OddsFooter.tsx'

interface ResultsProp {
  results: OddsResults
}

export function HeadlineSection({ results }: ResultsProp) {
  return <HeadlineStats horizons={results.horizons} columns={results.headlineColumns} />
}

export function IconArraySection({ results, onHorizonChange }: ResultsProp & { onHorizonChange: (age: number) => void }) {
  return (
    <IconArray
      horizonAge={results.clampedHorizonAge}
      minHorizon={results.minHorizon}
      maxHorizon={results.maxHorizon}
      onHorizonChange={onHorizonChange}
      youColor={YOU_COLOR}
      youAlive={results.youIcons.alive}
      change1={results.change1Series && results.change1Alive != null ? { label: results.change1Series.label, color: CHANGE1_COLOR, alive: results.change1Alive } : null}
    />
  )
}

export function LeversSection({ results }: ResultsProp) {
  return (
    <Levers
      levers={results.levers}
      change1Id={results.change1Lever?.id ?? null}
      change2Id={results.change2Lever?.id ?? null}
      change2IsDefault={results.change2IsDefault}
      change1Color={CHANGE1_COLOR}
      change2Color={CHANGE2_COLOR}
      onSelectChange2={results.onSelectChange2}
      onResetChange2={results.onResetChange2}
    />
  )
}

export function CauseBarsSection({ results }: ResultsProp) {
  return (
    <CauseCompareBars
      id="causes"
      causeList={results.orderedCauseList}
      youLifetime={results.youCauses.lifetime}
      averageLifetime={results.averageCauses.lifetime}
      youColor={YOU_COLOR}
      averageColor={AVERAGE_COLOR}
    />
  )
}

export function CauseStackedSection({ results, maxDisplayAge }: ResultsProp & { maxDisplayAge: number }) {
  return <CauseStackedArea causeList={results.orderedCauseList} colors={CAUSE_COLORS} breakdown={results.youCauses} maxDisplayAge={maxDisplayAge} />
}

export function MethodsSection() {
  return <Methods id="methodology" mock={model.meta.mock} model={model} />
}

export function FooterSection() {
  return <OddsFooter model={model} />
}

export interface ResultsSectionsProps {
  results: OddsResults
  onHorizonChange: (age: number) => void
  maxDisplayAge: number
  /** className for the wrapping flex stack that holds every section except the footer (which is always full-width, outside this wrapper - matches /odds/'s own layout). Defaults to a simple vertical gap-6 stack. */
  className?: string
}

export function ResultsSections({ results, onHorizonChange, maxDisplayAge, className }: ResultsSectionsProps) {
  return (
    <>
      <div className={className ?? 'flex flex-col gap-6'}>
        <HeadlineSection results={results} />
        <IconArraySection results={results} onHorizonChange={onHorizonChange} />
        <LeversSection results={results} />
        <CauseBarsSection results={results} />
        <CauseStackedSection results={results} maxDisplayAge={maxDisplayAge} />
        <MethodsSection />
      </div>
      <FooterSection />
    </>
  )
}
