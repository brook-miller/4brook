---
project: Odds - design
created: 2026-09-24
status: wave 1 deliverable
---

# Odds - design

## Name

Picked: **Odds**. Short, matches the working route (`/odds/`), reads as probability rather than doom, no route change needed.

Alternates considered:
- **Longview** - distinct, warmer, evokes the long-horizon chart. Loses the route-name tie-in.
- **Risk Age** - leans on the single strongest headline stat. Too narrow as a whole-tool name.
- **Your Odds** - more personal framing, slightly generic.
- **Foresight** - positive, but vague about subject matter.

Rejected outright: anything evoking "lifeline" - the gun/suicide factor makes that read as tone-deaf.

## Concept

Curve-first: a default profile (round 3: one person, not two) renders immediately on load, no submit step. Every input reshapes the chart, stats, icon array, and cause-of-death views live. The page argues its own thesis by showing it, not by telling you.

As of round 3 (2026-09-24, see "Round 3" below) the page dropped the Person A vs. Person B comparison. It's about one person - "you" - and what would move your odds most. The two highest-ranked changes (out of every factor's data-driven `lever`, or a legacy hard-coded fallback) are drawn alongside you on the chart.

## Layout - curve-first

The chart used to sit ~1100px down on desktop and ~2 screens down on mobile, behind the full compare-two-people form. Rebuilt around a single CSS Grid (`grid-cols-1 lg:grid-cols-[360px_1fr]`) so the chart is always the first thing rendered, on every breakpoint:

**Desktop (>=1024px), two columns:**
- Left: a sticky (`lg:sticky lg:top-4 lg:[grid-row:1/3]`) 360px inputs panel - header + Copy link, a one-line profile summary chip (`F 42 · Current · HS / GED · Under $60k`, in the You color), then the single profile editor (`PersonEditor`): sex, age, then every factor in `model.factors` + `model.additive` rendered generically off the model, no A/B tabs (round 3 dropped the two-person comparison, so there's exactly one profile and one editor - `PersonTabs.tsx` was deleted).
- Right: chart -> headline numbers -> icon array -> levers -> cause-of-death bars -> cause-mix-by-age -> methodology, in two plain flex stacks (see "Round 2 fixes" for why not more grid rows).

**Mobile/tablet (<1024px), one column, in this order:** header -> main chart -> headline numbers -> inputs (summary chip + profile editor) -> icon array -> levers -> cause bars -> cause-mix -> methodology -> footer. Same 3 grid items as desktop; the grid collapses to one column so they render in DOM order, which is already this order - no `order-*` utilities needed.

Mock banner (status/warning token, icon + label) sits above the grid, only rendered when `meta.mock`. Footer is outside the grid, full width below it.

## Chart choices

**Main chart - survival, not cumulative death, by default.** Toggle lets a reader flip to "died by." Survival reads less morbid, matches how life tables are normally presented, and is the FlowingData precedent (`references/choosing-a-form.md`: "one series is the point, rest are context" guided round 1; round 2 was two-plus-a-reference for A/B; round 3 is back to one-point-plus-context in spirit - You, Change #1, Change #2, and the average - still four series, still categorical rather than emphasis-based, since all four can be on screen and legible at once).

**Color: categorical slots 1-3** (blue `#3987e5` / orange `#d95926` / aqua `#199e70`, dark-mode steps from the dataviz skill's validated palette) for You / Change #1 / Change #2 - re-validated for round 3's 3-series all-pairs use (lines can cross, unlike a stack's adjacent-only segments): `node validate_palette.js "#3987e5,#d95926,#199e70" --mode dark --surface "#1a1a19" --pairs all` -> ALL CHECKS PASS (worst CVD ΔE 9.4, worst normal-vision ΔE 20.9). "You" (blue) is the one persistent identity on the page, reserved exclusively for it. Average is the muted/axis gray (`#898781`), deliberately outside the categorical set so it reads as background, not a third contender.

**Uncertainty band.** `survivalCurveWithBand` computes +-1.96 SE on the summed logHR (factors combine as independent variances - a documented simplification, not a joint CI) and renders it as a 12% fill in You's color; the change #1/#2 lines and the average reference are drawn without a band (only You's own uncertainty is shown - a lever's counterfactual curve doesn't carry its own re-estimated SE). The mock's SE is a flat 12% of \|logHR\| (placeholder); the live `model.json` carries real fitted SE per level/band from the Cox models, so the band width is real too.

**The "gap" identity** (`lifeExpectancyGap(curveA, curveB)`, in `engine.ts`) was round 2's A-vs-B framing - `meanRemainingLifetime(A) - meanRemainingLifetime(B)`, exactly the trapezoidal area between two survival curves. Round 3 doesn't frame anything as a two-curve gap (there's one person, and each lever already reports its own `yearsGained` from `leverAnalysis`), so the function is unused by the UI now, but stays in `engine.ts` and its self-check since it's still the correct way to turn any two curves into a years figure if a future view needs one.

**Reference line.** A dashed vertical marker at the population's median age at death (FlowingData-style annotation), labeled "avg. life expectancy." One line, not a grid - dashing here is legitimate (a threshold marker, not decoration).

**Cause-of-death bars.** Horizontal, sorted by max(you, average), direct-labeled ("Cancer: 38% vs 24%") per the brief - labels lead, bars confirm magnitude, no legend needed since color is already established by the main chart. Round 3: you vs. the average person your age, not a second profile.

**Cause-of-death stacked area.** Nine causes, but blue and orange (and, as of round 3, aqua) are off-limits (reserved for You/Change #1/Change #2 elsewhere on the page - a page-wide identity convention, even though this chart doesn't itself use those series), which leaves only 6 of the palette's 8 hues. Fix: heart/cancer/respiratory/stroke/Alzheimer's/suicide-homicide get the remaining 6 (aqua/yellow/magenta/green/violet/red - aqua is reused here since this chart has no You/Change series of its own to protect it from), kept in their original relative order from the documented 8-hue sequence so every adjacent pair is still a validated-safe CVD pair; diabetes and unintentional injury join "other" in the neutral-gray family, distinguished from it and each other by opacity rather than hue - legend + tooltip still name them exactly, nothing about the underlying data changes. Stacking order is a fixed canonical sequence (`CANONICAL_CAUSE_ORDER` in App.tsx), applied regardless of what order the model data lists causes in - the input order isn't guaranteed to keep the 6 colored hues adjacent-safe, this sort guarantees it. "Other" sorts last by construction (see cause bars). Round 3: this chart is you only (the A/B per-person toggle was removed with the comparison - `CauseStackedArea` no longer takes `active`/`onActiveChange`). Legend + hover tooltip, not direct labels - nine converging bands can't carry per-segment text.

**Icon array.** Round 3: one 10x10 grid (not two) - filled circle in You's color = alive as you are; a ring in Change #1's color = the additional people alive with that change; outline = neither. Age slider scrubs it. `aria-label` states the counts in words so the information doesn't live in color alone. Caption: "23 of 100 alive at 85; quitting smoking adds 12 more."

**Levers.** Single-hue horizontal bars (no ramp - a value-ramp on nominal categories is an anti-pattern), sorted by years gained. Round 3 rewired both the ranking and the interaction:
- **Ranking is data-driven.** `leverAnalysis` (in `engine.ts`) reads each factor's `lever.to[currentLevel]` from `model.json` when present - the target level, an imperative `phrase` for the chart legend, and `actionable` (false for circumstances like education/income). Falls back to the old hard-coded rules (smoking -> quit-now, BMI -> normal only, best unconstrained level otherwise, education/income hard-coded non-actionable) when a factor has no `lever` field yet - which is every factor in the current `model.json`, so the live page runs entirely on the legacy path today; the data-driven path is exercised by `engine.selfcheck.ts` against the mock model, which does carry `lever` data.
- **Non-actionable levers ("circumstances")** are still ranked honestly alongside habits, but marked with a "Circumstance" badge, and only promoted into the default Change #1/#2 slots (`pickDefaultLevers`) if fewer than 2 actionable levers clear the years floor.
- **Click swaps Change #2, not a hover preview.** Change #1 is always the top-ranked lever (fixed). Clicking any other lever in the list sets it as Change #2 on the chart (`onSelectChange2` in `App.tsx`, state reset to the default whenever the profile changes); a "Reset to default" link appears once it's been overridden.

Any lever under 0.25y is hidden - noise, not advice. "Not sure" is excluded as a lever target everywhere - recommending "answer 'not sure'" isn't actionable advice. The old separate gun/additive note (a line below the ranked list) is gone: additive levers (e.g. gun ownership) now appear directly in the same ranked `leverAnalysis` list as everything else, since the engine already unifies multiplicative and additive levers into one sorted array.

Two factors needed *narrower* treatment than "try every other level, keep the best" in the legacy fallback path (`legacyFactorTarget`), found by review against real data - still the active behavior today since no factor in `model.json` ships `lever` data yet:
- **Smoking**, from "current": the naive best-level search picked "Never smoked" (instant, unrealistic un-smoking) over the realistic quit-and-recover path, because an instant jump to never-smoker risk is always more generous than actually walking the recovery curve. Fixed: the only candidate from "current" is "quit now," which `meanRemainingLifetimeWithSwap`/`survivalCurveWithSwap` already simulated correctly (walking former_lt10 -> former_10to19 -> former_20plus by years-since-quit) - the bug was only in *labeling* the naive winner "Never smoked" and *not offering* the realistic option at all. Former/never/not-sure smokers get no smoking lever - there's no single next action to rank for them.
- **BMI**: the fitted curve's point estimates aren't monotonic (a mild "overweight" protective wobble is a known feature of real BMI-mortality data, not noise to route around), so an unconstrained best-level search could suggest "Normal -> Overweight." The only lever target for BMI is "normal," never a level further from it.

**Smooth age effects.** `Factor.anchorAges` (one age per band - the person-year-weighted mean age of that band) turns the step function at `ageBands` into a linear interpolation between anchors, flat outside the first/last anchor. Applied everywhere a factor's `logHR`/`se` is read: the all-cause hazard, every cause-specific hazard, and the "not sure" prevalence-weighted mixtures (they all route through the same `interpolateByAge` helper). Falls back to the old step function when `anchorAges` is absent or mismatched in length - the real `model.json` now ships anchors, the mock does too (illustrative values). Verified with a self-check that compares hazard just below vs. just above a band edge.

## Interaction

- Crosshair + tooltip on the main chart: pointer move, tap, or arrow-key-when-focused: all three set the same `activeAge` state. Shift+arrow steps by 5.
- Tooltip never gates a value - the same numbers are in headline stats, cause bars, and icon-array captions without hovering.
- Copy link: `navigator.clipboard.writeText`, falls back to a hidden-textarea `execCommand('copy')`, "Copied" for 2s.
- State lives in the URL hash (not query string): `#sex=f&age=42&smoking=current&education=...&income=...&bmi=...&gun=...&horizon=85` - one profile, no `a.`/`b.` prefixes (round 3 dropped those along with the second person). Written on every change via `history.replaceState` (no history spam) and once on mount (so Copy Link works before any edit). A `hashchange` listener re-syncs on back/forward or an in-page link to a different profile.
- Level `help` text (long explanations moved out of the now-shorter labels) renders as a small persistent caption under the *selected* pill in each segmented control, not just an on-hover title - so the detail is readable without hovering, which matters most on touch/mobile where hover doesn't exist. The native `title` tooltip stays too, as a preview on any option before selecting it.
- Chart subtitle reads as a sentence, not a number fragment: "Quitting smoking adds about 6.9 years; household income: $150k+ adds about 4.9 years." - built from each plotted change's own `phrase` and `yearsGained`, gerund-cased for the first clause and lowercased for any after it. Falls back to "Nothing we model would move your odds much - here's how you compare to [the average]" when no lever clears the years floor (see "Round 3" below).

## Accessibility

- All inputs are native `<input type="radio">` / `type="range">`, visually restyled - keyboard nav, focus rings, and screen-reader semantics come free.
- Headline stats: stacked label-then-values, not a table. A real table with named columns (up to 4, round 3: You / + Change #1 / + Change #2) doesn't fit 375px without horizontal scroll, and that scroll has no visible affordance - a column would silently disappear. Caught this by testing at 375px, not by inspecting the markup.
- Chart SVGs are `role="img"` with a `<title>`; the crosshair readout is `aria-live="polite"`.
- Contrast: dark-theme tokens taken directly from the dataviz skill's validated palette, not eyeballed.
- Icon arrays and stacked-area causes state their values in text (aria-label, tooltip), never color-only.

## Real data is wired in

`src/odds/data/index.ts` imports `./model.json` (built by `odds/pipeline/build_model.py`) and exports it as `model`; `mockModel.ts` stays in the tree and is what `engine.selfcheck.ts` runs against, so the math stays covered even as the real data changes underneath it. The live `model.json` now carries every contract field, including the two that landed mid-build: `notSureCorrection` (real, not the mock's trivial empty map) and `anchorAges` on every factor (see "Smooth age effects" above) - both verified in the rendered page, not just by reading the JSON.

To revert to the mock (e.g. if `model.json` is mid-regeneration and something looks off), swap the export in `src/odds/data/index.ts`:

```ts
import { mockModel } from './mockModel.ts'
export const model: OddsModel = mockModel
```

Three real bugs found and fixed while checking against real data, all the same class - static "this is a placeholder" copy that wasn't actually conditioned on `model.meta.mock`, plus one lever bug only visible once real hazard ratios replaced the mock's round numbers:
- `<MockBanner />` was rendered unconditionally - kept showing with real data loaded. Now gated on `model.meta.mock`.
- `Methods.tsx` had a trailing "every number on this page is currently a placeholder" line with no gate at all. Now conditional on a `mock` prop.
- The smoking lever picked "Current -> Never smoked" (nobody can un-smoke) instead of "Quit now," and BMI could suggest moving *away* from "normal" (a real, non-monotonic wobble in the fitted BMI curve, not model error) - see "Levers" above for the fix.

## Swapping the model, generally

One line, in `src/odds/data/index.ts` (see above) - nothing else imports `mockModel.ts` or `model.json` directly. The pipeline's model must match `src/odds/model/types.ts` exactly: `Factor.prevalence`, `Factor.anchorAges`, `meta.sources`, `causes: CauseModel`, `notSureCorrection`, and a `not_sure` level id on every factor and on the gun additive factor (the engine special-cases that id - it never needs to appear as a literal key in `logHR`/`prevalence`/`delta`).

## Round 2 fixes (post-review against real data)

- **Desktop row-height coupling bug.** `lg:[grid-row:1/-1]` on the sticky sidebar doesn't reach implicit rows (`-1` only resolves within the *explicit* grid) - so the sidebar only ever spanned row 1, and the tall left-panel content overflowed visually while row 2 ("Headline numbers") got pushed down by ~800px of dead space. Fixed by restructuring to exactly 3 grid items: the right column is pre-bundled into two plain flex stacks (chart+headline; everything after inputs), each immune to row coupling since they're not separate grid rows, and the sidebar spans a real number (`lg:[grid-row:1/3]`) matching those 2 known rows. Verified at 1000/1024/1280px - normal gaps throughout, no dead space.
- **Cause palette - 8 distinct hues isn't achievable.** Confirmed with the validator: even the 6 non-blue/orange hues fail an all-pairs CVD check (worst normal-vision ΔE 7.8, well under the 15 floor), and 8 is obviously worse. A stacked chart only needs *adjacent*-pair safety per the skill's own chart-form rule, which the 6 hues do pass cleanly - but two non-adjacent causes (diabetes, unintentional injury) still read confusably similar to others via the legend, which functions as an all-pairs comparison surface even though the stack itself doesn't. Resolution: gave diabetes and unintentional injury real hues (reusing violet and yellow respectively, since "only 'other' should be gray") placed non-adjacent to their twin in a stacking order chosen so every adjacent pair reuses one of the 5 validated-safe edges (`node validate_palette.js "#c98500,#199e70,#c98500,#d55181,#008300,#9085e9,#e66767,#9085e9" --mode dark --surface "#1a1a19"` -> ALL CHECKS PASS), and added direct on-chart labels at the right edge for any band wide enough to hold text - the explicitly-suggested fallback for what hue alone can't disambiguate.
- **Mobile feedback gap.** Added `MobileStickyBar` (lg:hidden), shown via IntersectionObserver only while `#inputs` is in view: "Median age at death - Person A 76 - Person B 86 - Person B +8.6 yrs". Verified it appears/disappears correctly while scrolling through the form.
- **Mobile stacked-area chart.** Axis text was rendering at ~5-6px because a fixed viewBox scaled down ~0.5x on a 375px screen (font-size is in the same user-coordinate system as everything else, so it shrinks with the viewBox). Fixed with a `matchMedia`-driven responsive viewBox (340x300 on mobile vs. 680x320 on desktop) so user-space units stay close to 1:1 with real pixels; axis font bumped to 11px on mobile. Also simply taller.
- **Header gradient hard edge.** Added a `from-transparent to-gray-950` fade at the bottom of the gradient block instead of a flat cutoff into the page background.

## Round 3: single person + top changes

Brook's request (2026-09-24): drop the Person A vs. Person B comparison. The page is about one person, and shows the top 2 changes that move their odds. This was a large refactor (a prior agent got partway through and ran out of context mid-way - `engine.ts`, its self-check, and `useProfileState.ts` were already done and tested; everything downstream of them, `App.tsx` and most components, still had the old A/B shape and didn't compile).

- **State: one `Profile`, not `{ a, b }`.** `useProfileState.ts` replaces the deleted `useComparisonState.ts` - same URL-hash-backed pattern, but one profile (`#sex=f&age=42&smoking=...` etc., no `a.`/`b.` prefix). `PersonTabs.tsx` is deleted; `PersonEditor.tsx` lost its `label`/color-identity chrome (redundant with the page's single "You" identity) and now takes `profile` directly.
- **Levers are data-driven, unified, and rankable as "circumstances."** `LeverResult` (in `engine.ts`) gained `id`/`isAdditive`/`actionable`/`phrase`/`currentLevelLabel`/`targetLevelLabel` in place of the old `factorId`/`bestLevelId`/`bestLevelLabel`. `leverAnalysis` reads each factor's `lever.to[currentLevel]` from the model when present (target level + legend `phrase` + `actionable`), falling back to the pre-round-3 hard-coded rules (smoking -> quit-now, BMI -> normal, everything else -> best level, education/income hard-coded non-actionable) when `model.json` hasn't shipped `lever` data yet - which is the case for every factor today, so the live page runs the legacy path end to end (verified against the real model in the browser, not just the mock). Additive factors (gun ownership) are folded into the same ranked list instead of a separate note. `pickDefaultLevers` picks the top 2, preferring actionable levers and only falling back to non-actionable ("circumstance") ones if fewer than 2 actionable levers clear the 0.25y floor.
- **Main chart: You / Change #1 / Change #2 / average**, not A/B/average. `CumulativeChart.tsx` takes `you` (with its uncertainty band), `change1`/`change2` (`ChangeSeries | null`, each with its own color/label/curve), and `average` - colors are categorical slots 1-3 (blue/orange/aqua), re-validated all-pairs for this round (see "Chart choices" above). Change #1 is always the top-ranked lever; clicking any other lever in the ranked list swaps it into Change #2 (`Levers.tsx`'s `onSelectChange2`), with a "Reset to default" link once overridden - state resets automatically whenever the profile changes (React's "adjust state during render" pattern, not a `useEffect`, to avoid a cascading-render lint error). The subtitle is a plain sentence built from each plotted lever's own `phrase`/`yearsGained` ("Quitting smoking adds about 6.9 years; household income: $150k+ adds about 4.9 years.").
- **Headline numbers, icon array, cause bars, cause-mix area, mobile sticky bar** all dropped their `a`/`b` props for `you`/`change1`(/`change2`) or `you`/`average`, per component - see "Chart choices" above for the icon-array and cause-chart specifics. `HeadlineStats` now takes a flexible `columns` array (1-3: You, always; +Change #1 and +Change #2 when they exist) instead of fixed `aStats`/`bStats`, so it degrades cleanly to a single "You" column when no lever clears the floor.
- **If no lever clears 0.25y**, the page says so plainly (the chart subtitle's fallback sentence) and shows just you vs. the average - `Levers.tsx` shows "Nothing we model would move your odds by more than a few months from here," and the headline table only renders the "You" column. Not observable against the current `model.json` for any profile tried during review (there's always at least a BMI or gun lever), but exercised via `engine.selfcheck.ts`'s "fewer than 2 actionable levers" case and by hand-testing several unfavorable profiles.
- **Methods copy generalized**: names factors and their count via `model.factors.map(f => f.label)` instead of hard-coding "smoking, education, income, and BMI," and added a paragraph on the "one person, top changes, circumstances" framing plus a note that additional factors (exercise, alcohol, whenever the pipeline ships them) are ranked and rendered the same generic way - no more asserting they're absent as inputs.

## Sentence variants (wave 2, 2026-09-24)

Brook's request: turn the inputs into an English sentence with a dropdown per
variable ("I'm a woman aged 42 who smokes...") sitting on top of the main
chart, tried as 4 independent designs at `/odds1/`.. `/odds4/`. `/odds/`
(this doc's "round 3" page, above) stays exactly as-is behaviorally and is
the comparison baseline; only its chart mode toggle changed (see below),
shared by all 5 pages.

One agent built the shared foundation plus `/odds1/` ("inline native
selects"). Three more agents build `/odds2/`.. `/odds4/` in parallel,
**each owning only `src/odds/variants/vN/**`** - nothing else needs to
change to ship a new variant. What follows is that foundation's API.

### Shared computation: `src/odds/shared/useOddsResults.ts`

`useOddsResults(profile: Profile, horizonAge: number): OddsResults` - every
number the page shows, extracted verbatim from the pre-refactor `App.tsx`
(curves for You/Change #1/Change #2/average, lever ranking and default
top-2 selection, the "swap Change #2" override state + reset, headline
stats, icon-array counts, cause breakdowns). It reads `model` itself (the
usual `data/index.ts` singleton import) - callers only ever pass `profile`
and `horizonAge`. `horizonAge` is a second argument (not read off `profile`)
because it's separate UI state `useProfileState` also returns, for the
icon-array age slider.

Every variant's `App.tsx` is therefore just:

```ts
const { profile, horizonAge, setSex, setAge, setFactorLevel, setAdditiveLevel, setHorizonAge } = useProfileState(model)
const results = useOddsResults(profile, horizonAge)
```

`OddsResults` bundles everything downstream code needs: `youBand`,
`averageCurve`/`averageLabel`/`referenceAge`, `levers`/`change1Lever`/
`change2Lever`/`change2IsDefault`, `change1Series`/`change2Series`
(`ChangeSeries | null`, ready for `CumulativeChart`), `onSelectChange2`/
`onResetChange2`, `horizons`/`youStats`/`headlineColumns`, `minHorizon`/
`maxHorizon`/`clampedHorizonAge`/`youIcons`/`change1Alive`, `youCauses`/
`averageCauses`/`orderedCauseList`, and `youMedianAge`.

The module also exports the page's fixed constants and one helper, all
moved here unchanged from the old `App.tsx`: `YOU_COLOR`, `CHANGE1_COLOR`,
`CHANGE2_COLOR`, `AVERAGE_COLOR`, `CAUSE_COLORS`, `CANONICAL_CAUSE_ORDER`,
`MAX_DISPLAY_AGE`, `HORIZONS`, and `summarizeProfile(profile)` (the
"F 42 · Current · HS/GED · Under $60k" one-line chip text - still used by
`/odds/`'s sidebar; a sentence variant probably doesn't need it, since the
sentence itself is the summary).

### Shared result sections: `src/odds/shared/ResultsSections.tsx`

Everything below the main chart, original order: headline numbers -> icon
array -> levers list -> cause bars -> cause stacked area -> methods ->
footer/data sources. `<ResultsSections results={results} onHorizonChange={setHorizonAge} maxDisplayAge={MAX_DISPLAY_AGE} />`
renders the lot (as a fragment: an inner `flex flex-col gap-6` wrapper for
everything except the footer, then `<FooterSection />` full-width). Each
piece is also exported standalone, so a variant can reorder/interleave/skip
them instead of taking the bundle: `HeadlineSection`, `IconArraySection`
(needs `onHorizonChange` too), `LeversSection`, `CauseBarsSection`,
`CauseStackedSection` (needs `maxDisplayAge`), `MethodsSection`,
`FooterSection` - all take just `{ results }` (plus the two noted extras).
Every piece reads `model` and the color constants itself; `/odds/`'s own
`App.tsx` and v1's `App.tsx` both use the individual pieces (not the
wholesale bundle) so the footer isn't double-nested inside a `max-w-7xl`
container - see either for the pattern.

`MockBanner` (top-of-page, gated on `model.meta.mock`) isn't part of this
bundle - it's unconditional top-of-page chrome, not a "result", so each
variant renders `{model.meta.mock && <MockBanner />}` itself, same as
`/odds/`.

### Sentence phrases: `src/odds/sentence/phrases.ts`

`buildSentenceParts(model, profile, { leverColors?, minAge?, maxAge? })`
returns one flat, ordered `SentencePart[]` for the *whole* sentence -
alternating `{ type: 'text', text }` and `{ type: 'slot', ... }` - with all
join punctuation (commas, the Oxford "and", the final period) already
baked in as `text` parts. A variant just maps over the array; it never
computes separators itself. Order is sex/age, then every `model.factors[]`
in model order, then every `model.additive[]` in model order - generic
iteration, not a hardcoded field list, so a new pipeline factor still
renders (see fallback below) instead of silently vanishing or crashing the
page.

Each `SentenceSlotPart` carries: `id` (`'sex'`/`'age'`/the factor or
additive id - what to hand `setFactorLevel`/`setAdditiveLevel`),
`slotKind` (`'sex' | 'age' | 'factor' | 'additive'`), `value` (current
level id, age as a string), `options: { value, label }[]` (the phrase
text for every level, e.g. smoking's `current` level reads "smoke"),
`fieldLabel` (human name - "Sex", "Age", or the factor's own `.label` -
for an accessible name on the control, since the in-sentence text itself
doesn't name the variable), and an optional `leverColor`.

`applySentenceChange(slot, value, { setSex, setAge, setFactorLevel, setAdditiveLevel })`
routes a slot's new value back to the right `useProfileState` setter, so a
control's `onChange` can be one line instead of a per-variant switch.

**Unknown factors/levels never break the sentence.** Six factor ids
(`smoking`, `education`, `income`, `bmi`, `exercise`, `alcohol`) and one
additive id (`gun`) have hand-written natural-language templates (see the
`FACTOR_TEMPLATES`/`ADDITIVE_TEMPLATES`/`*_PHRASES` maps). Any other factor
the pipeline ships later falls back to a self-labeling clause,
`"{factor.label}: {level.label}"`, for the whole clause; a level id missing
from an otherwise-known factor's phrase map falls back the same way for
just that one option. Verified by hand (temporarily adding a 7th mock
factor and an unmapped smoking level) rather than by an automated test.

**Lever color underline.** Pass `leverColors: { [change1Lever.id]: CHANGE1_COLOR, [change2Lever.id]: CHANGE2_COLOR }`
and whichever slot is currently plotted as Change #1/#2 gets `leverColor`
set, so the sentence and chart visibly connect (v1: a solid colored
underline in place of the default dashed gray one - see below).

### Chart changes shared by all 5 pages: `components/CumulativeChart.tsx`

- **Mode toggle**: the old "Still alive"/"Died by" segmented pair is now
  one icon button (upper right of the card), `aria-pressed` on whether
  death-mode is showing, `aria-label`/`title` stating what clicking will
  switch *to*, and an SVG glyph (descending vs. ascending curve) showing
  the *current* mode. Same `mode`/`onModeChange` props as before - only
  the internal markup changed. Applies to `/odds/` too (screenshotted
  working there during this wave's review).
- **`actions?: ReactNode`** - extra control(s) in the header row, left of
  the toggle (v1 passes `<CopyLinkButton />` here). `/odds/` doesn't pass
  it - renders nothing extra, byte-for-byte the same header as before.
- **`headerSlot?: ReactNode`** - a block rendered inside the card, above
  *everything* else (including the title/subtitle/actions row) - this is
  where a variant's sentence goes, so it's "above the plot" and the
  built-in subtitle + legend visibly "follow" it. `/odds/` doesn't pass
  it either, so its card is unaffected.

### Chosen design: editorial chips and popovers (was `/odds2/`)

Brook picked v2 on 2026-09-30. It now serves `/odds/` (`src/odds/App.tsx`, `components/Sentence.tsx`, `components/Chip.tsx`). The sentence sits directly under the header tagline, outside the chart card, followed by a privacy note (answers never leave the page and are never stored; they live only in the URL hash). The sentence says "I" once per sentence: "I'm a woman aged 42. I smoke, finished high school or a GED, have a household income under $60k and a BMI of 18.5-25, don't exercise, have never been a drinker, and don't own a handgun." v1 (native selects), v3 (question and answer) and v4 (sticky sentence), the version switcher, the old sidebar layout, and the `/odds1/`-`/odds4/` entry pages were sent to the Recycle Bin on 2026-09-30.

- Hero-scale sentence (inline `clamp(1.25rem, 1.05rem + 1.2vw, 1.875rem)`; `text-2xl/3xl` weren't compiled anywhere yet). Every slot is a pill button with a chevron that opens a listbox popover; age uses the same popover with the 25-90 list.
- Change #1/#2 chips take their line color and a "+N.N yrs" badge.
- A11y: `aria-haspopup="listbox"`, `aria-expanded`, `aria-activedescendant` (focus never leaves the button, so Esc restores focus by construction); arrows/Home/End move, Enter/Space commit, Esc/outside click close.
- Bugs fixed during build: the popover must be portaled to `document.body` (a `<div>` inside the sentence `<p>` is invalid HTML and the browser re-parents it); the close-on-scroll listener must ignore scrolls inside the panel.
- Gap: no hover-to-emphasize the matching chart line (needs an optional `emphasizedSeries` prop on `CumulativeChart`).

### Known gaps (sentence variants)

- The sentence's generic fallback clause (`"{factor.label}: {level.label}"`) is verified only against a temporary mock factor.
- No automated UI tests for the variants; all verified by hand in the browser at 375 and 1280.
- Coordinator fixes after the variant builds: `leverAnalysis` now treats a factor's `lever` data as authoritative (an unmapped level means no suggestion; previously it fell back to the unconstrained best level, which suggested never-drinkers start light drinking); `formatYears` pluralizes everything except exactly 1.0; the education lever phrase is now "A bachelor's degree" so "with a bachelor's degree" reads correctly.

## Known gaps

- **Uncertainty band ignores cross-factor correlation** and carries no SE for the additive (gun) term, and is only drawn for the "You" curve (a lever's counterfactual curve has no re-estimated SE of its own).
- **Clamp-at-0 in the cause split** (PLAN.md's own caveat) means cause-of-death shares can sum to slightly under the true total when an additive delta is negative enough to floor a cause at 0.
- **Diabetes and unintentional injury share a hue with alzheimers/cancer respectively** in the cause-mix chart - 8 distinct all-pairs-safe hues isn't achievable once blue/orange/aqua are reserved for You/Change #1/Change #2 (see "Round 2 fixes"). Mitigated with direct on-chart labels and a stacking order where the reuse is never adjacent, but a reader relying on the legend's color alone, without reading the direct labels, could still conflate a pair at a glance.
- **Levers are data-driven** from `model.json` `lever` fields (all 6 factors + gun). The legacy hard-coded rules only run for a factor with no `lever` field. A sweep of 14,440 suggested changes across sex x age x alcohol x BMI x exercise x smoking found none outside the allowed `lever.to` mappings.
- No automated component/interaction tests - `engine.selfcheck.ts` covers the math (51 checks, run via `node --experimental-strip-types src/odds/model/engine.selfcheck.ts`); the UI was verified by hand at 375px and 1280px against the live `model.json`, including the lever-swap interaction and the URL-hash round trip.

## Screenshots

Full-page captures against the live `model.json` (no mock banner), default profile (F 42, current smoker, HS/GED, under $60k, normal BMI, no gun).

![[Images/odds-design-desktop.png]]
*Desktop (1280px), full page, round 3. One profile in the sticky 360px left panel (summary chip + generic factor editor, no A/B tabs). Chart shows You / + Quit smoking / + Household income: $150k+ / average, with the plain-sentence subtitle. Headline numbers, icon array (single grid, orange ring = additional alive with Change #1), and the ranked lever list (Change #1/#2 badges, "Circumstance" badges on education/income) below. Cause bars and cause-mix area are you vs. the average person, no toggle.*

![[Images/odds-design-mobile.png]]
*375px, full page, round 3. Order: header -> chart -> headline numbers -> inputs (single profile) -> icon array -> levers -> cause bars -> cause-mix -> methodology -> footer. No horizontal scroll at this width. (The sticky feedback bar - "Median age at death 76 · quit smoking: 85" - only appears mid-scroll while the inputs section is in view, so it isn't visible in this static full-page capture - verified separately via live scroll.)*



![[Images/odds2-desktop.png]]
*`/odds2/`, desktop, full page: editorial chips with popovers.*

![[Images/odds2-mobile.png]]
*`/odds2/`, 375px.*





