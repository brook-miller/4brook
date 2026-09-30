// Odds v2 - "Editorial chips and popovers", chosen by Brook (2026-09-30) as the
// /odds/ page. The sentence is the page's hero: large editorial type directly
// under the header tagline, above the chart card. Every variable is a pill/chip - not a native
// <select> - that opens a custom popover listbox (see components/Chip.tsx).
// Whichever variable is the active Change #1/#2 lever gets that line's chart
// color plus a "+N.N yrs" badge, so the sentence visibly points at the chart.
//
// Everything below the chart (headline numbers, icon array, levers, cause
// charts, methods, footer) is the shared `ResultsSections` bundle, reused
// wholesale exactly like v1 - this variant is only a different *input*
// design, not a different results layout.

import { useState } from 'react'
import { model } from './data/index.ts'
import { useProfileState } from './state/useProfileState.ts'
import { CHANGE1_COLOR, CHANGE2_COLOR, MAX_DISPLAY_AGE, useOddsResults } from './shared/useOddsResults.ts'
import { CauseBarsSection, CauseStackedSection, FooterSection, HeadlineSection, IconArraySection, LeversSection, MethodsSection } from './shared/ResultsSections.tsx'
import { MockBanner } from './components/MockBanner.tsx'
import { OddsHeader } from './components/OddsHeader.tsx'
import { CumulativeChart } from './components/CumulativeChart.tsx'
import type { ChartMode } from './components/CumulativeChart.tsx'
import { CopyLinkButton } from './components/CopyLinkButton.tsx'
import { applySentenceChange, buildSentenceParts } from './sentence/phrases.ts'
import { Sentence } from './components/Sentence.tsx'

export default function App() {
  const { profile, horizonAge, setSex, setAge, setFactorLevel, setAdditiveLevel, setHorizonAge } = useProfileState(model)
  const [mode, setMode] = useState<ChartMode>('survival')
  const results = useOddsResults(profile, horizonAge)

  // Ties the sentence back to the chart: whichever factor/additive is
  // currently plotted as Change #1/#2 gets its chip colored to match that
  // line, plus a small "years gained" badge (see Chip.tsx).
  const leverColors: Partial<Record<string, string>> = {}
  const yearsGainedById: Partial<Record<string, number>> = {}
  if (results.change1Lever) {
    leverColors[results.change1Lever.id] = CHANGE1_COLOR
    yearsGainedById[results.change1Lever.id] = results.change1Lever.yearsGained
  }
  if (results.change2Lever) {
    leverColors[results.change2Lever.id] = CHANGE2_COLOR
    yearsGainedById[results.change2Lever.id] = results.change2Lever.yearsGained
  }
  const sentenceParts = buildSentenceParts(model, profile, { leverColors })

  return (
    <div className="min-h-screen bg-gray-950 text-gray-300">
      <OddsHeader />

      {/* The sentence is the page's input: it sits right under the tagline, above the chart. */}
      <section aria-label="Your profile" className="max-w-7xl mx-auto px-6 mt-10">
        <Sentence
          parts={sentenceParts}
          yearsGainedById={yearsGainedById}
          onChange={(slot, value) => applySentenceChange(slot, value, { setSex, setAge, setFactorLevel, setAdditiveLevel })}
        />
      </section>

      <main className="max-w-7xl mx-auto px-6 pb-4">
        {model.meta.mock && <MockBanner />}

        <div className="flex flex-col gap-6 mt-10">
          <CumulativeChart
            id="chart"
            mode={mode}
            onModeChange={setMode}
            currentAge={profile.age}
            maxDisplayAge={MAX_DISPLAY_AGE}
            you={results.youBand}
            change1={results.change1Series}
            change2={results.change2Series}
            average={results.averageCurve}
            averageLabel={results.averageLabel}
            referenceAge={results.referenceAge}
            actions={<CopyLinkButton />}
          />

          <HeadlineSection results={results} />
          <IconArraySection results={results} onHorizonChange={setHorizonAge} />
          <LeversSection results={results} />
          <CauseBarsSection results={results} />
          <CauseStackedSection results={results} maxDisplayAge={MAX_DISPLAY_AGE} />
          <MethodsSection />
        </div>
      </main>

      <FooterSection />
    </div>
  )
}
