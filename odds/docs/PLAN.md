---
project: Odds (working name) - cumulative chance of dying by age, by risk factor
route: 4brook.com/odds/
created: 2026-09-24
status: v1 built and reviewed locally (2026-09-24); not committed or deployed
---

# Odds - plan

## Does the data exist?

Yes, for all four named factors, but from different kinds of sources. Confidence is my prior and is being checked in wave 1.

| Factor | Best source | What it gives | Confidence |
|---|---|---|---|
| Baseline (age, sex) | NCHS U.S. Life Tables (latest, 2022 or 2023) / SSA period life table | Single-year death probability qx, 0-100+ | High |
| Smoking | NHIS + Linked Mortality Files (public, CDC FTP); benchmark Jha et al. NEJM 2013 | Current smokers lose ~10 yrs; HR ~3 vs never; quitting before 40 recovers ~90% | High |
| Post-secondary education | NHIS-LMF (EDUC1); benchmark Case & Deaton PNAS 2021/2023, NCHS Health US | BA vs no BA gap in adult life expectancy ~3+ yrs and widening | High |
| Household income >$150k | NHIS-LMF ratio-to-poverty >= 5.0 (~$156k for a family of 4 in 2024 dollars); benchmark Chetty et al. JAMA 2016 / Opportunity Insights tables | Top vs bottom income gap ~10-15 yrs; mortality by age x income percentile | High (proxy mapping is approximate) |
| Gun ownership | Studdert et al. NEJM 2020 (handgun owners, CA cohort of 26M: suicide HR 3.3 men / 7.2 women); Studdert et al. Annals IM 2022 (homicide, cohabitants HR ~2.3); firearm death rates by age x sex from NCHS | Cause-specific (suicide/homicide) excess risk, not all-cause | Medium - observational, confounded, only via firearm causes |

Gun ownership is not in any mortality cohort with all-cause follow-up. We model it as an additive, cause-specific excess hazard (firearm suicide + homicide), not a multiplier on everything.

## The better take (hypotheses to validate in wave 1)

1. **One mutually adjusted model instead of multiplied HRs.** Most calculators multiply independent published hazard ratios. Education and income are correlated, so multiplying double counts. Fit all factors together on NHIS-LMF microdata.
2. **Age-varying effects.** HRs shrink with age (smoking ~3x at 50, ~2x at 80). Estimate by age band.
3. **Calibrated to today's life table.** Cohort HRs combined with current baseline qx. Population average must reproduce the life table exactly.
4. **Conditional on your age now.** Curve starts at the user's current age, not birth.
5. **Levers ranked.** "Quit smoking: +7.1 yrs; finish BA: +2.0 yrs" - which change moves the odds most.
6. **Risk communication done right.** Icon array (100 people like you), "risk age" equivalent, you vs. average person your age.
6b. **Cause of death, personalized.** How people with your profile tend to die vs the average person (e.g. a smoker's mix shifts toward cancer and lung disease). Only FlowingData shows cause of death, and only by age/sex/race.
7. **Honest.** Associations, not causes. Show CIs. Say what is unknown (guns especially).

## Architecture

- Lives inside the existing 4brook Vite + React + Tailwind v4 site as a second Vite entry: `4brook/odds/index.html` -> `4brook.com/odds/`. No router needed.
- App code: `4brook/src/odds/` (already covered by `tsconfig.app.json`).
- Data the app loads: `4brook/src/odds/data/model.json` (bundled, built by the pipeline).
- Pipeline: `4brook/odds/pipeline/` - Python with `uv run` and PEP 723 inline deps. Raw downloads in `odds/pipeline/raw/` (gitignored), outputs in `odds/pipeline/out/`.
- Docs: `4brook/odds/docs/` (PLAN, SOURCES, MODEL, COMPETITIVE, DESIGN, METHODS).
- Screenshots: vault `Images/odds-*.png`.
- Not deploying. Pushing to `main` auto-deploys to 4brook.com via GitHub Pages, so that waits for Brook.

## Model contract (shared by pipeline and app)

```ts
export type Sex = 'female' | 'male'

export interface OddsModel {
  meta: { version: string; generated: string; mock: boolean; notes: string[]
          sources: { id: string; label: string; url: string; usedFor: string }[] }  // rendered as the source links below the footer notes
  maxAge: number                              // last age index, e.g. 110
  baseline: {
    source: string                            // e.g. "NCHS U.S. Life Tables, 2023"
    qx: Record<Sex, number[]>                 // annual death prob at exact age 0..maxAge; qx[maxAge] = 1
  }
  factors: Factor[]                           // multiplicative, from the mutually adjusted cohort model
  calibration: Record<Sex, number[]>          // E[RR(X, age)] among people alive at each age (index = age)
  notSureCorrection: Record<Sex, Record<string, number[]>>  // key = "Not sure" factor ids, sorted, joined by '+', for 2+ factors;
                                              // = E[prod RR_f] / prod E[RR_f] over those factors (NHIS 2023), index = age.
                                              // Engine multiplies the profile RR by it, so all-"Not sure" == average exactly.
  additive: AdditiveFactor[]                  // e.g. gun ownership: excess annual hazard, population-weighted mean 0
  causes: CauseModel                          // splits each age's deaths by cause; does not change the all-cause curve
  benchmarks?: Benchmark[]                    // published numbers to validate against
}

export interface CauseModel {
  source: string
  list: { id: CauseId; label: string }[]
  share: Record<Sex, Record<CauseId, number[]>>             // population share of deaths by cause, index = age; sums to 1 per age
  logHR: Record<CauseId, Record<string, Record<Sex, Record<string, number[]>>>>  // [cause][factorId][sex][levelId][band]
  calibration: Record<CauseId, Record<Sex, number[]>>        // E[RR_c(X, age)] among the living, index = age
  additiveCause: Record<string, CauseId>                     // additive factor id -> cause it adds to, e.g. { gun: 'suicide_homicide' }
}

export type CauseId = 'heart' | 'cancer' | 'respiratory' | 'stroke' | 'alzheimers' | 'diabetes'
  | 'unintentional_injury' | 'suicide_homicide' | 'other'

export interface Factor {
  id: string; label: string; question: string
  reference: string                           // level id whose logHR is 0
  levels: { id: string; label: string; help?: string }[]
  ageBands: number[]                          // band lower bounds, e.g. [25, 65, 80]
  anchorAges: number[]                        // one per band (person-year-weighted mean age in the band); logHR (all-cause and
                                              // cause-specific) is linearly interpolated between anchors by age, flat outside,
                                              // so curves don't kink at band edges. Pipeline calibration uses the same rule.
  logHR: Record<Sex, Record<string, number[]>>   // [sex][levelId][bandIndex]
  se?: Record<Sex, Record<string, number[]>>
  prevalence: Record<Sex, Record<string, number[]>>  // share of the living population at each level, index = age (NHIS 2023); powers "Not sure"
  lever?: Lever                               // which changes the page may suggest for this factor (absent = no suggestions)
  source: string; notes?: string
}

// Data-driven "changes that move your odds" (Brook, 2026-09-24, round 3).
// `to[fromLevel]` = target level; only listed from-levels get a suggestion. Special target 'quit_now' (smoking only):
// current smoker -> former_lt10 for 10 years, then former_10to19, then former_20plus.
// Never suggest a change that isn't a real improvement: omit mappings like normal -> overweight BMI or anything -> "start drinking".
export interface Lever {
  to: Record<string, string>
  phrase: string                              // short imperative for the chart legend, e.g. "Quit smoking", "Exercise 150+ min a week"
  actionable: boolean                         // false for education/income: shown, but marked as a circumstance rather than a habit
}
// "Not sure" / skip for any factor: RR_f(a) = sum over levels of prevalence * exp(logHR) (same for cause logHRs).
// For an additive factor, "Not sure" = delta 0 (population average by construction).

export interface AdditiveFactor {
  id: string; label: string; question: string
  levels: { id: string; label: string; help?: string }[]
  delta: Record<Sex, Record<string, number[]>>   // excess annual hazard vs population average, index = age
  lever?: Lever                               // gun: { to: { handgun_owner: 'none' }, phrase: "Don't keep a handgun", actionable: true }
  source: string; notes?: string
}

export interface Benchmark { id: string; description: string; value: number; source: string }
```

Engine math: `h = -ln(1 - qx)`; `h_profile(a) = h(a) * exp(sum logHR) / calibration(a) + sum delta(a)`; `q_profile = 1 - exp(-h_profile)`; survival from current age by product.

Cause split (Brook added 2026-09-24): the all-cause model drives the curve. For each cause c, `raw_c(a) = share_c(a) * exp(sum logHR_c) / calibration_c(a)`; rescale the raw values so they sum to the multiplicative part of `h_profile(a)`; add the gun delta to `suicide_homicide` (clamp at 0). Deaths by cause at age a = `S(a) * q_profile(a) * h_c(a) / h_profile(a)`. Outputs: lifetime probability of dying of each cause from the current age, and cause mix by age, for you and for the average person. NHIS-LMF `UCOD_LEADING` gives heart, cancer, CLRD, unintentional injury, stroke, Alzheimer's, diabetes, and "other" (flu/pneumonia, kidney, residual). Suicide and homicide sit in the residual, so `suicide_homicide` uses the `other` HRs, and its baseline share comes from NCHS.

## Page requirements (Brook, 2026-09-24)

- ~~Compare two people (A vs B).~~ Replaced in round 3: **one person**, and the page shows the **top 2 changes** that move their odds. Main chart: you, you with change #1, you with change #2, average person as reference. The full ranked list of changes stays; clicking one swaps it onto the chart.
- Round 4 (Brook): inputs as an English sentence with dropdowns ("I'm a woman aged 42 who smokes...") on top of the first chart; Still alive / Died by becomes an icon toggle in the chart's upper right. Four versions at /odds1/ .. /odds4/ (original /odds/ kept for comparison):
  1. Inline native selects styled as underlined text; no sidebar.
  2. Editorial sentence with colored chips and custom popovers; chips for the top-2 changes carry the chart line color and a "+6.9 yrs" badge.
  3. Question and answer: the input sentence plus a generated answer paragraph with the key numbers; changes in the answer are clickable to toggle chart lines.
  4. Sticky sentence: collapses into a compact sticky bar on scroll; values open as bottom sheets on mobile and popovers on desktop.
- Round 4 decision (Brook, 2026-09-30): v2 won. It is now served at /odds/, with the sentence directly under the header tagline (outside the chart card) and no version switcher. /odds1/../odds4/ are dev-only and not in the production build.
- Copy link: the profile lives in the URL hash, and a "Copy link" button copies the URL.
- Methodology section on the page.
- Footer notes, and below them links to every data source (from `meta.sources`).

## Scope of inputs

Required: sex, current age (25-90). Factors: smoking (never / current / former by years since quit), education, household income (bands incl. $150k+), BMI, gun (personally own a handgun), and (round 3) exercise and alcohol. Race is not an input. Household size was considered and dropped: it would only re-map income to the poverty line.

## Agents and waves

All agents run on Sonnet (lower effort). I review each deliverable.

**Wave 1 (parallel)**

| Agent | Deliverables | Done when |
|---|---|---|
| sources | `docs/SOURCES.md`; `raw/published/*`; `out/baseline_qx.json`; `out/gun_additive.json`; `out/benchmarks.json` | Every number traced to a file or a table/page citation |
| microdata | `pipeline/nhis_*.py`; `out/nhis_model.json` (factors + calibration); `docs/MODEL.md` | Current-vs-never smoking HR within range of Jha 2013; diagnostics reported |
| competitive | `docs/COMPETITIVE.md` (+ `Images/odds-competitor-*.png`) | 10+ tools reviewed; gaps and 5-8 concrete ideas |
| design | `odds/index.html`, `vite.config.ts` MPA entry, `src/odds/**` with engine + mock model, `docs/DESIGN.md` (+ `Images/odds-design-*.png`) | `npm run build` passes; works at 375px and desktop; mock clearly labeled |

**Wave 2** - assemble `model.json` from `out/*` (`pipeline/build_model.py`), wire into the app, apply competitive findings, validation pass against benchmarks, `docs/METHODS.md`.

**Wave 3** - my review, fixes, summary for Brook with open decisions.

## Guardrails for agents

- No invented numbers. If a value can't be sourced, say so.
- Downloads only from official or academic sources (cdc.gov, ssa.gov, census.gov, opportunityinsights.org, nber.org, journal sites). No executables.
- No account creation, no accepting data-use agreements (e.g. CDC WONDER click-through), no form submissions. Flag instead.
- No git commits or pushes. Don't touch `public/reading/` or the existing homepage components.

## Open decisions for Brook

1. Name and route (`/odds/` is a placeholder).
2. Deploy to 4brook.com, and whether to link it from the homepage.
3. ~~Whether to include more factors.~~ BMI in; exercise and alcohol added in round 3. Marital status is available in NHIS (not added).
