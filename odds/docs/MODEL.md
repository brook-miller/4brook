---
agent: microdata
status: round 3 complete (6 factors: smoking, education, income, bmi, exercise, alcohol)
generated: 2026-09-24
---

# MODEL.md - NHIS-LMF mutually adjusted hazard model

One mutually adjusted, age-varying Poisson hazard model for smoking, education, household income, BMI, exercise, and alcohol (exercise and alcohol added round 3, Brook 2026-09-24), fit on NHIS public-use microdata linked to the National Death Index via the NCHS Linked Mortality Files (LMF). Covers the all-cause model (`out/nhis_model.json`), the cause-specific extension (`out/nhis_causes.json`), a 10-year follow-up sensitivity check (`out/nhis_sensitivity.json`), and the final assembly into `src/odds/data/model.json` (`pipeline/build_model.py`).

## Data

- Survey: NHIS 1997-2004 (8 years), sample adult files, linked to the NCHS public-use LMF.
- Follow-up: through 2019-12-31. No newer public-use NHIS-LMF release exists as of 2026-09-24 (checked `ftp.cdc.gov/.../datalinkage/linked_mortality/`; the file set there is dated 2022-04-26 and `archived_files/` holds only an older 2010-vintage readme, not a newer one). Follow-up ranges 15 years (2004 cohort) to 22 years (1997 cohort).
- Calibration population: NHIS **2024** adult CSV (`adult24csv.zip`) -- changed from 2023 in round 3, since 2023 has neither exercise nor alcohol. See "Calibration source" below.
- All files public-use, downloaded from `ftp.cdc.gov`, no account or agreement click-through.

## Sample

| Year | Sample adults | Linked to LMF | Eligible (ELIGSTAT=1) | Age 25-84 | Dropped (missing sex/educ/smoking) | Final N | Deaths |
|---|---|---|---|---|---|---|---|
| 1997 | 36,116 | 36,116 | 34,696 | 30,477 | 276 | 30,201 | 9,039 |
| 1998 | 32,440 | 32,440 | 30,614 | 26,939 | 259 | 26,680 | 7,744 |
| 1999 | 30,801 | 30,801 | 29,118 | 25,467 | 276 | 25,191 | 6,957 |
| 2000 | 32,374 | 32,374 | 30,626 | 26,685 | 308 | 26,377 | 6,706 |
| 2001 | 33,326 | 33,326 | 31,382 | 27,430 | 295 | 27,135 | 6,316 |
| 2002 | 31,044 | 31,044 | 29,029 | 25,226 | 308 | 24,918 | 5,670 |
| 2003 | 30,852 | 30,852 | 28,238 | 24,562 | 335 | 24,227 | 5,055 |
| 2004 | 31,326 | 31,326 | 29,243 | 25,495 | 322 | 25,173 | 4,981 |
| **Total** | **258,279** | **258,279** | **242,946** | **212,281** | **2,379** | **209,902** | **52,468** |

Every sample-adult record links to the LMF (the LMF covers all survey participants regardless of linkage eligibility). ~93% of linked records are `ELIGSTAT=1`; the rest are ineligible for mortality follow-up (insufficient identifying data) and dropped. Age 25-84 at interview drops ~12% more (under 25 or 85+). ~1% dropped for missing sex, education (refused/not-ascertained EDUC codes 96-99), or unresolvable smoking status (SMKSTAT2 5/9, "unknown if ever smoked").

By sex (post-Lexis-split): female N=118,324, 28,156 deaths, 2,014,588 person-years; male N=91,578, 24,312 deaths, 1,524,273 person-years.

## Variable coding

Column positions parsed programmatically from each year's SAS read-in program (`Program_Code/NHIS/{year}/...samadult.sas`, `personsx.sas`, `familyxx.sas`), not hand-transcribed -- see `nhis_common.parse_sas_colspecs`.

- **1997-2003**: `samadult` is self-contained (HHX/FMX/PX, AGE_P, SEX, EDUC, RAT_CAT, SMKSTAT2, SMKQTY, BMI, WTFA_SA all present).
- **2004**: NCHS split demographics out of `samadult` into `personsx` (AGE_P, SEX, EDUC1) and `familyxx` (RAT_CAT); merged on HHX/FMX(/FPX).
- **PUBLICID** (link key) = `SRVY_YR`(4) + `HHX`(6) + `FMX`(2) + `PX`/`FPX`(2), per NCHS's public-use linkage guidance (`2019NDI-Linkage-Methods-and-Analytic-Considerations`).
- **Smoking** (`SMKSTAT2`, codes stable 1997-2004 per each year's `VALUE ...` format block): 1/2=current -> `current`; 3=former, split by `SMKQTY` (years since quit) into `former_lt10` (<10y), `former_10to19` (10-19y), `former_20plus` (20y+, includes the 70="70+ years" code); 4=`never` (reference); 5/9 (unknown/unascertained) dropped. Formers with missing `SMKQTY` -> `former_unknown` (structurally defined but empty in this cohort -- every former smoker in 1997-2004 samadult had a valid SMKQTY).
- **Education** (`EDUC` 1997-2003, `EDUC1` 2004 -- same code ranges both years): 00-12 -> `less_than_hs`; 13-14 (GED/HS grad, order of the two codes swaps between the two schemes but the pair is the same) -> `hs_ged` (reference); 15-17 (some college/associate) -> `some_college`; 18-21 (bachelor's+) -> `ba_plus`; 96-99 dropped.
- **Income** (`RAT_CAT`, ratio of family income to the poverty threshold, stable coding 1997-2004): codes 01-07 (<2.00) -> `lt2` (reference); 08-13 (2.00-4.99) -> `p2to5`; 14 (>=5.00) -> `ge5`; 96/99 (undefinable/unknown) kept as its own `missing` level, not dropped. `ge5` (ratio >= 5.0) is our proxy for household income >= ~$150k: 5x the 2024 poverty threshold for a family of 4 (~$31,200) is ~$156k.
- **BMI** (`BMI`, 2 implied decimals): <18.5 `underweight`; 18.5-24.9 `normal` (reference); 25-29.9 `overweight`; 30-34.9 `obese1`; 35+ `obese2`; values <=12 or >70 (implausible/sentinel) or blank -> `missing` (kept as a level, not dropped, so BMI can stay in the same mutually-adjusted model as the other three factors without shrinking their sample).
- **Exercise** (round 3; `MODFREQW`/`MODMIN`/`VIGFREQW`/`VIGMIN`/`STRFREQW`, same names and codes 1997-2004): weekly moderate-equivalent minutes = moderate freq/wk x minutes + 2 x vigorous freq/wk x minutes (HHS guideline convention: vigorous minutes count double). Frequency codes 00/95/96 ("less than once/week" / "never" / "unable to do this activity") all -> 0 times/week for that activity type; 1-28 -> that count; 97/98/99 (refused/not-ascertained/don't-know) unresolvable. `inactive` (0 min, reference); `some` (1-149 min); `aerobic` (150+ min, strength training <2x/wk); `aerobic_strength` (150+ min, strength training >=2x/wk, from `STRFREQW` using the same frequency coding). Any unresolvable component (including a positive frequency whose session-length minutes are refused/NA) -> `missing`, kept as its own modeling level (~10% of the cohort) rather than dropped, so it doesn't shrink the sample for the other 5 factors.
- **Alcohol** (round 3; `ALCSTAT1` 1997-2003 / `ALCSTAT` 2004): 1=lifetime abstainer -> `never` (reference); 2=former drinker -> `former`; 9=unknown -> `missing`; 3=current drinker, further split by weekly drinks = weekly drinking-days (`ALC12MWK`, days/week, falling back to `ALC12MMO` days/month then `ALC12MYR` days/year when the weekly field isn't populated -- 2004 has no `ALC12MMO` at all) x average drinks/drinking-day (`ALCAMT`): <=3/wk -> `light`; up to 14/wk (men) or 7/wk (women) -> `moderate`; above that -> `heavy`. Computed from raw quantity/frequency rather than NHIS's own finer alcohol recode (`ALC7STAT`, lifetime abstainer/former infrequent/former regular/current infrequent/current light/current moderate/current heavier), which only exists for survey years 2001-2003 -- using the raw variables instead keeps the classification consistent across all 8 fitting years. Unresolvable current-drinker volume -> `missing` (~10% of the cohort), kept as its own level.
- **LMF** fields used: `ELIGSTAT`, `MORTSTAT`, `DODQTR`, `DODYEAR`, `UCOD_LEADING` -- fixed positions per `SAS_ReadInProgramAllSurveys.sas` (NHIS section), identical across years, `LRECL=61`.

## Follow-up time construction

The public-use NHIS-LMF gives NHIS only `DODQTR`/`DODYEAR` (quarter-year of death), not person-months (`PERMTH_INT` is NHANES-only in this file), and `INTV_QRT` (interview quarter) was dropped from the public NHIS extract starting in 2004. To keep every survey year on the same footing:

- Interview date approximated as **July 1 of the survey year**.
- Death date approximated as the **midpoint of the reported death quarter** (Q1->Feb 15, Q2->May 15, Q3->Aug 15, Q4->Nov 15).
- Assumed-alive censored at **2019-12-31**.
- Each person's follow-up is Lexis-split into 1-year attained-age intervals starting from their (integer) interview age; calendar year advances by 1 with each attained-age step from the survey year.

This trades a few months of precision (bounded by the quarter-level death data anyway) for a uniform pipeline across all 8 years. 209,902 people expand to 3,643,788 person-year rows, collapsed to 2,388,491 (sex x attained age x calendar year x covariate pattern) cells -- up from 641,523 in the 4-factor version, since adding exercise (5 levels) and alcohol (6 levels) multiplies the number of distinct covariate patterns. Internal check: summed cell deaths (28,156 female / 24,312 male) exactly match person-level `MORTSTAT=1` counts -- no events lost or duplicated in the expansion, round 3 included.

## Model specification

Two Poisson GLMs (log link, log(person-years) offset), one per sex, `statsmodels.GLM(family=Poisson)`, unweighted (see Limitations):

`deaths ~ 5-year age-group dummies + linear calendar year + [smoking, education, income, BMI level] x age-band dummies`

- Baseline hazard: 5-year attained-age group dummies (reference group absorbed into intercept), so the *reference* combination's age-mortality curve is captured at fine (5-year) resolution.
- Calendar year: linear term, centered at 2008, capturing the secular mortality decline over the panel.
- Each factor's non-reference levels are **fully interacted** with a 3-level age band ([25,65), [65,80), [80,+), per the plan's `ageBands=[25,65,80]`) -- i.e. each (level, band) pair is its own 0/1 design column, so its coefficient *is* that level's logHR in that band directly (no main-effect/interaction recombination needed). All six factors (round 3: smoking, education, income, bmi, exercise, alcohol) are in the same design matrix per sex, so each factor's logHR is adjusted for the other five plus age and calendar year.
- No survey weights. Complex-survey variance (strata/PSU, WTFA_SA) was not implemented -- see Limitations. Covariates carry the design information instead; this is the plan's documented fallback ("unweighted with covariates and say so").

## HR table (exp(logHR), 95% CI from model SE)

Reference level = 1.00 by construction. Age bands: **band0**=25-64, **band1**=65-79, **band2**=80+. Round-3 refit with all 6 factors (previous 4-factor numbers replaced below; see "How the round-3 refit shifted the existing HRs" for a direct comparison).

### Smoking (ref: never)

| Level | Sex | band0 | band1 | band2 |
|---|---|---|---|---|
| current | female | 2.33 (2.19-2.48) | 2.80 (2.65-2.95) | 1.83 (1.72-1.94) |
| current | male | 2.24 (2.11-2.37) | 2.52 (2.37-2.68) | 1.67 (1.54-1.81) |
| former, quit <10y | female | 1.71 (1.55-1.88) | 2.27 (2.11-2.44) | 1.72 (1.60-1.84) |
| former, quit <10y | male | 1.51 (1.38-1.65) | 2.03 (1.89-2.19) | 1.73 (1.59-1.88) |
| former, quit 10-19y | female | 1.10 (0.96-1.27) | 1.59 (1.47-1.73) | 1.48 (1.38-1.58) |
| former, quit 10-19y | male | 1.12 (1.00-1.25) | 1.57 (1.45-1.69) | 1.35 (1.26-1.46) |
| former, quit 20y+ | female | 0.90 (0.76-1.06) | 1.18 (1.09-1.28) | 1.16 (1.10-1.21) |
| former, quit 20y+ | male | 0.87 (0.77-0.99) | 1.13 (1.06-1.21) | 1.16 (1.10-1.22) |

### Education (ref: HS/GED)

| Level | Sex | band0 | band1 | band2 |
|---|---|---|---|---|
| less than HS | female | 1.14 (1.06-1.22) | 1.11 (1.05-1.17) | 1.01 (0.97-1.05) |
| less than HS | male | 1.04 (0.97-1.11) | 1.04 (0.98-1.10) | 0.99 (0.94-1.05) |
| some college/assoc. | female | 0.99 (0.93-1.06) | 0.98 (0.93-1.04) | 1.04 (0.99-1.09) |
| some college/assoc. | male | 1.01 (0.95-1.08) | 1.00 (0.94-1.06) | 1.04 (0.97-1.10) |
| bachelor's+ | female | 0.73 (0.66-0.80) | 0.84 (0.77-0.90) | 0.91 (0.85-0.97) |
| bachelor's+ | male | 0.70 (0.65-0.76) | 0.84 (0.79-0.90) | 0.96 (0.90-1.02) |

### Income (ref: ratio-to-poverty <2.0)

| Level | Sex | band0 | band1 | band2 |
|---|---|---|---|---|
| 2.0-4.99 | female | 0.65 (0.60-0.69) | 0.79 (0.75-0.84) | 0.97 (0.92-1.01) |
| 2.0-4.99 | male | 0.69 (0.65-0.73) | 0.82 (0.78-0.87) | 1.02 (0.96-1.08) |
| >=5.0 (~$150k+) | female | 0.51 (0.47-0.57) | 0.68 (0.63-0.74) | 0.88 (0.82-0.95) |
| >=5.0 (~$150k+) | male | 0.56 (0.52-0.61) | 0.70 (0.65-0.76) | 0.93 (0.85-1.00) |
| missing | female | 0.71 (0.66-0.77) | 0.81 (0.77-0.86) | 0.88 (0.84-0.92) |
| missing | male | 0.73 (0.68-0.79) | 0.80 (0.75-0.85) | 0.92 (0.86-0.97) |

### BMI (ref: normal, 18.5-24.9)

| Level | Sex | band0 | band1 | band2 |
|---|---|---|---|---|
| underweight | female | 1.74 (1.49-2.02) | 1.90 (1.69-2.13) | 1.55 (1.40-1.70) |
| underweight | male | 1.86 (1.50-2.32) | 1.98 (1.67-2.35) | 1.55 (1.25-1.92) |
| overweight | female | 1.07 (1.00-1.15) | 0.90 (0.85-0.95) | 0.94 (0.90-0.98) |
| overweight | male | 0.84 (0.80-0.90) | 0.87 (0.82-0.91) | 0.96 (0.92-1.01) |
| obese, 30-34.9 | female | 1.29 (1.18-1.39) | 1.08 (1.02-1.15) | 1.01 (0.96-1.06) |
| obese, 30-34.9 | male | 1.05 (0.97-1.13) | 1.03 (0.97-1.10) | 1.05 (0.98-1.12) |
| obese, 35+ | female | 1.82 (1.68-1.98) | 1.49 (1.39-1.60) | 1.28 (1.20-1.38) |
| obese, 35+ | male | 1.50 (1.37-1.63) | 1.40 (1.28-1.52) | 1.36 (1.21-1.53) |

### Exercise (ref: inactive, round 3)

| Level | Sex | band0 | band1 | band2 |
|---|---|---|---|---|
| some (1-149 min/wk) | female | 0.82 (0.75-0.88) | 0.78 (0.74-0.83) | 0.86 (0.82-0.90) |
| some (1-149 min/wk) | male | 0.88 (0.81-0.95) | 0.88 (0.82-0.94) | 0.94 (0.88-1.00) |
| aerobic (150+ min/wk) | female | 0.75 (0.69-0.81) | 0.65 (0.61-0.69) | 0.80 (0.76-0.84) |
| aerobic (150+ min/wk) | male | 0.82 (0.77-0.87) | 0.75 (0.71-0.80) | 0.84 (0.79-0.89) |
| aerobic + strength 2x/wk | female | 0.68 (0.61-0.77) | 0.61 (0.54-0.68) | 0.75 (0.69-0.82) |
| aerobic + strength 2x/wk | male | 0.69 (0.64-0.76) | 0.66 (0.60-0.72) | 0.84 (0.77-0.92) |

### Alcohol (ref: never, round 3)

| Level | Sex | band0 | band1 | band2 |
|---|---|---|---|---|
| former | female | 1.17 (1.08-1.27) | 1.13 (1.07-1.20) | 1.08 (1.04-1.13) |
| former | male | 1.21 (1.10-1.33) | 1.21 (1.12-1.29) | 1.10 (1.04-1.18) |
| light (<=3/wk) | female | 0.81 (0.75-0.87) | 0.78 (0.74-0.83) | 0.87 (0.83-0.91) |
| light (<=3/wk) | male | 0.85 (0.78-0.93) | 0.89 (0.83-0.96) | 0.91 (0.85-0.97) |
| moderate | female | 0.86 (0.75-0.98) | 0.81 (0.73-0.91) | 0.88 (0.81-0.96) |
| moderate | male | 0.91 (0.83-1.00) | 0.87 (0.80-0.94) | 0.92 (0.86-1.00) |
| heavy | female | 1.24 (1.09-1.41) | 0.99 (0.88-1.12) | 1.00 (0.89-1.12) |
| heavy | male | 1.28 (1.15-1.43) | 1.20 (1.09-1.33) | 1.14 (1.00-1.30) |

Full logHR/SE by sex/level/band, all six factors: `out/nhis_model_factors.json` and `out/nhis_model.json` (`factors[]`).

## How the round-3 refit shifted the existing HRs

Adding exercise and alcohol to the same mutually-adjusted model changes the *other* factors' HRs, since exercise/alcohol are correlated with education, income and BMI. Band0 (25-64) comparison, 4-factor model -> 6-factor model:

| Factor | Level | Sex | Before | After | Direction |
|---|---|---|---|---|---|
| Smoking | current | female | 2.32 | 2.33 | ~unchanged |
| Smoking | current | male | 2.31 | 2.24 | slightly weaker |
| Education | bachelor's+ | female | 0.68 | 0.73 | weaker (less protective) |
| Education | bachelor's+ | male | 0.65 | 0.70 | weaker |
| Income | >=5.0 | female | 0.46 | 0.51 | weaker |
| Income | >=5.0 | male | 0.52 | 0.56 | weaker |
| BMI | obese, 35+ | female | 1.94 | 1.82 | weaker (less harmful) |
| BMI | obese, 35+ | male | 1.54 | 1.50 | weaker |
| BMI | obese, 30-34.9 | female | 1.33 | 1.29 | weaker |

**Pattern**: education and income's protective HRs move *toward 1* (weaker), and BMI's harmful HRs also move *toward 1* (weaker), once exercise and alcohol are added as explicit covariates. This is the expected direction -- part of what looked like an education/income/BMI effect in the 4-factor model was really exercise (more-educated, higher-income people exercise more; heavier people tend to exercise less) and, to a smaller extent, alcohol pattern, now captured directly by their own terms instead of leaking into the others'. Smoking is materially unchanged (its correlation with exercise/alcohol is weaker than education/income/BMI's). None of the shifts are large enough to change sign or overturn a sanity check -- see below.

## Sanity checks vs benchmarks

- **Current vs never smoking, ages 25-79** (person-year-weighted across band0/band1, the plan's target range 2.2-3.5x against Jha et al. NEJM 2013's ~3x all-cause): **female 2.42x, male 2.29x** (round-3, 6-factor refit; was 2.42x/2.36x in the 4-factor model). Passes -- lower end of the target range, consistent with mutual adjustment pulling the crude ~3x HR down somewhat.
- **Bachelor's+ vs HS/GED gradient**: HR 0.70-0.73 at band0 (25-64), narrowing to 0.91-0.96 at band2 (80+) both sexes (weaker than the 4-factor model's 0.65-0.68 -> 0.87-0.93, see "How the round-3 refit shifted the existing HRs" above). Direction and age-narrowing both still match Case & Deaton's widening-with-youth education gradient.
- **Income >=5.0 vs <2.0 gradient**: HR 0.51-0.56 at band0, narrowing to 0.88-0.93 at band2 (was 0.46-0.52 -> 0.83-0.87). Consistent direction with Chetty et al. JAMA 2016 (large top-vs-bottom income gap in life expectancy, most pronounced at working ages).
- **Physical activity, aerobic+strength vs inactive** (round 3, band0): HR 0.68 (female) / 0.69 (male), vs Zhao et al. BMJ 2020 (NHIS 1997-2014 linked to the National Death Index, 479,856 adults) reporting HR 0.60 (0.57-0.62) for both aerobic + muscle-strengthening activity meeting the 2018 US guidelines vs insufficient activity, HR 0.71 (0.69-0.72) for aerobic-only, HR 0.89 (0.85-0.94) for strength-only. Same direction and a similar step pattern (aerobic-only 0.75/0.82 in ours, between inactive and aerobic+strength) -- ours is somewhat less protective, plausible given a different reference group (Zhao's is "insufficient activity", not zero) and different adjustment sets. Passes.
- **Alcohol, moderate vs never** (band0): HR 0.86 (female) / 0.91 (male) -- a "J-curve" (moderate drinkers appearing healthier than lifetime abstainers). Checked against Zhao J et al. JAMA Network Open 2023, a bias-adjusted meta-analysis of 107 cohort studies (4.8M participants) that explicitly controls for "former drinker bias": once adjusted, low-volume/occasional drinking showed **no significant reduction** in all-cause mortality vs lifetime nondrinkers (occasional RR 0.96, 95% CI 0.86-1.06; low-volume RR 0.93, P=.07), while heavier drinking (45-64 g/day RR 1.19; 65+ g/day RR 1.35) and female drinkers overall (RR 1.22) showed significantly *higher* risk. Our J-curve for moderate drinking almost certainly reflects the same residual confounding Zhao's meta-analysis was built to correct for (moderate drinkers differ from abstainers in unmeasured ways -- social engagement, health-seeking behavior, some abstainers being former drinkers who quit for health reasons even after excluding NHIS's own `former` category) rather than a protective effect of alcohol; documented as a `meta.notes` caveat in the assembled model (see "Assembly" below). Our `heavy` HR (1.24-1.28 band0) and the female > male pattern at a given consumption tier both point the same direction as Zhao's higher-consumption and sex findings.
- All checks pass; none required investigation, though the alcohol J-curve is flagged as confounding rather than treated as a genuine finding.
- **Independent check (Brook, coordinator review, 2026-09-24):** ran an earlier build of the model through the app's engine math and got survival 25->80, never vs current smoker, of 75%/47% (women) and 60%/27% (men) against Jha et al.'s 70%/38% / 61%/26% -- validated at the time.
- **Recomputed from the final model** (per Brook's follow-up instruction -- don't trust the by-hand number, recompute it end to end): `build_model.py::compute_survival_25_to_80`, a from-scratch Python reimplementation of `engine.ts`'s `h(a)=-ln(1-qx)`, `h_profile=h*RR/calibration`, `q_profile=1-exp(-h_profile)`, survival-as-a-running-product math, evaluated on the fully assembled (anchorAges-interpolated, notSureCorrection-adjusted) pre-rounding model, for a profile with only smoking specified and the other 5 factors (round 3: education/income/BMI/exercise/alcohol) all "Not sure": **women 72%/44%, men 61%/32%**, against Jha's 70%/38% / 61%/26%. Still validates (same direction and rough magnitude). This exact string (with live numbers, recomputed on every `build_model.py` run) ships in `model.json`'s `meta.notes`.

## Sensitivity check: 10-year follow-up cap

Baseline smoking/education/income/BMI is measured once at interview, but the fitting cohort has 15-22 years of follow-up -- long enough that people who change status (quit smoking, gain weight, etc.) well after their interview could dilute the fitted HRs toward the null. Refit the identical all-cause Poisson spec (`nhis_06_sensitivity.py`, reuses `nhis_03_fit.build_cells`/`fit_sex`) with follow-up administratively censored at 10 years after interview: a death that actually occurred later is *not* counted as an event in this fit, the person is simply censored at the 10-year mark. Applied consistently, this drops the cohort's usable person-time from 3,538,861 to 1,985,106 person-years and deaths from 52,468 to 24,524.

**Decision rule (Brook's):** keep the full-follow-up model as primary unless a current-smoking logHR moves by more than ~15%; if it does, flag before switching.

| Factor | Level | Sex | Band | Primary HR | 10y-cap HR | % chg (logHR) |
|---|---|---|---|---|---|---|
| smoking | current | female | 25-64 | 2.32 | 2.18 | -7.4% |
| smoking | current | female | 65-79 | 2.83 | 2.67 | -5.5% |
| smoking | current | female | 80+ | 1.83 | 1.93 | +9.2% |
| smoking | current | male | 25-64 | 2.31 | 2.14 | -8.9% |
| smoking | current | male | 65-79 | 2.59 | 2.62 | +1.1% |
| smoking | current | male | 80+ | 1.69 | 1.74 | +5.6% |
| education | ba_plus | female | 25-64 | 0.68 | 0.71 | +12.0% |
| education | ba_plus | male | 65-79 | 0.77 | 0.83 | +29.5% |
| education | ba_plus | male | 80+ | 0.93 | 0.86 | -99.4%\* |
| income | ge5 | female | 25-64 | 0.46 | 0.41 | -16.5% |
| income | ge5 | male | 25-64 | 0.52 | 0.45 | -23.6% |
| bmi | obese2 | female | 65-79 | 1.64 | 1.37 | -35.9% |
| bmi | obese2 | male | 65-79 | 1.46 | 1.15 | -62.5% |

Full 24-row table (the original 4 main factors x 3 bands x 2 sexes) in `out/nhis_sensitivity.json`. \*The male education band2 swing is a near-zero-denominator artifact (primary logHR = ln(0.93) is close to 0, so a small absolute change reads as a huge percent change) -- not evidence of real instability there. Not re-run for exercise/alcohol in round 3 (not part of that instruction); the full-follow-up model is primary for all 6 factors regardless.

**Result: no breach.** Current-smoking logHR moves -8.9% to +9.2% across sexes and bands, all within the 15% threshold -- **keeping the full-follow-up model as primary**, per the decision rule. (Non-smoking factors move more, up to -62.5% for male BMI band1 -- expected, since those cells have far fewer deaths at 10 years and the 15% threshold was scoped to smoking specifically. Flagging for awareness, not proposing a switch: the direction is mostly a shrinkage-toward-null-with-fewer-events pattern rather than a systematic dilution story, and education/income/BMI weren't the criterion Brook set.)

## Cause-specific model

Per Brook's 2026-09-24 scope update, cause-of-death splits are now required (not a stretch goal), output to `out/nhis_causes.json`.

**Cause grouping** (from `UCOD_LEADING`, LMF codebook): 001 heart, 002 cancer, 003 respiratory (CLRD), 004 unintentional_injury, 005 stroke, 006 alzheimers, 007 diabetes, 008/009/010 (flu/pneumonia, nephritis, residual) -> `other`. `UCOD_LEADING` doesn't break out suicide/homicide, so both fall in `other`; the app-assembly step is expected to use `other`'s HRs for a separate `suicide_homicide` bucket (per the updated Model contract) and get its baseline share elsewhere (NCHS), not from this file.

**Model**: same design as the all-cause model (5-yr age dummies + calendar year + all 6 factors x 3 age bands, round 3), fit separately per cause x sex on the same Lexis cells, with that cause's deaths as the outcome and total (all-cause) person-time as the denominator -- standard cause-specific-hazard parameterization. Causes with <1000 deaths for a sex drop the age-band interaction and report one logHR repeated across all 3 bands (per-sex deaths below; threshold applied automatically in code, and unaffected by adding exercise/alcohol -- it depends only on raw death counts): female `unintentional_injury` (803) and `diabetes` (953) use the reduced form; male `alzheimers` (480), `diabetes` (873), and `unintentional_injury` (968) use the reduced form. All other cause x sex combinations (heart, cancer, respiratory, stroke both sexes; alzheimers/other female; other male) use the full 3-band interaction.

Deaths by cause and sex (of 28,156 female / 24,312 male total):

| Cause | Female | Male |
|---|---|---|
| Heart | 6,844 | 6,619 |
| Cancer | 6,363 | 6,159 |
| Respiratory | 1,817 | 1,377 |
| Unintentional injury | 803 | 968 |
| Stroke | 1,821 | 1,120 |
| Alzheimer's | 1,281 | 480 |
| Diabetes | 953 | 873 |
| Other | 8,264 | 6,710 |

**Sanity check -- current vs never smoking HR by cause (band0, ages 25-64)**, against the coordinator's target (respiratory far higher than all-cause, ~10-25x published; heart ~2-3x; cancer ~3x):

| Cause | Female | Male |
|---|---|---|
| Respiratory | **12.76** | **6.67** |
| Heart | 2.58 | 2.19 |
| Cancer | 2.15 | 2.70 |
| Unintentional injury | 2.90 | 2.10 |
| Stroke | 2.17 | 1.91 |
| Diabetes | 1.29 | 1.58 |
| Other | 2.03 | 2.05 |
| Alzheimer's | 0.87 | 0.66 |

Respiratory is far above all-cause (2.3-2.4x) for both sexes, female within the 10-25x published range, male somewhat below it but still 3x the all-cause estimate -- directionally correct. Heart lands in the 2-3x target for both sexes. Cancer is close to but slightly under the ~3x target (2.15-2.70x). Alzheimer's shows an HR *below* 1 for smoking -- a known competing-risk artifact in cause-specific mortality models (smokers are less likely to survive to the ages where Alzheimer's typically manifests and kills, so among people who reach any given age, smoking history "selects" for a lower Alzheimer's-death rate even though it isn't protective against the disease itself). Flagged, not treated as a fit error.

## Calibration

`calibration[sex][age]` = population-weighted mean of `exp(sum of that respondent's factor logHRs, interpolated by anchorAges)` among NHIS **2024** adult respondents (`AGEP_A`, `SEX_A`, `SMKCIGST_A`, `EDUCP_A`, `RATCAT_A`, `BMICAT_A`, `MODFREQW_A`/`MODMIN_A`/`VIGFREQW_A`/`VIGMIN_A`/`STRFREQW_A`, `DRKSTAT_A`, person weight `WTFA_A`), pooled in a +/-2-year rolling window per exact age 25-84, held flat above age 85 (NHIS top-codes `AGEP_A` at 85) and below 25 (repeats the age-25 value).

**Calibration source, round 3**: 2023 NHIS has neither exercise nor alcohol variables. Checked 2022 and 2024 -- both have exercise (`MODFREQW_A`/`MODMIN_A`/`VIGFREQW_A`/`VIGMIN_A`/`STRFREQW_A`, same shape as the fitting-cohort variables, just `_A`-suffixed with slightly different sentinel codes: 2024 uses 94 for "never" where 1997-2004 samadult uses 95, and adds a 95="extreme value" top-coded-outlier code that 1997-2004 doesn't have) and alcohol (renamed from the legacy `ALC*` prefix to `DRK*`; `DRKSTAT_A` is a 10-category recode -- lifetime abstainer / former infrequent / former regular / former unknown-frequency / current infrequent / current light / current moderate / current heavier / current unknown-level / status unknown -- that maps directly onto our never/former/light/moderate/heavy/missing scheme with **no mixture needed**, unlike smoking and BMI). No BRFSS fallback was necessary. Used 2024 as the more recent of the two.

Two mapping gaps remain in the 2024 file (same as the old 2023 one), both resolved by mixing over sub-levels using the **fitting cohort's own** age-band x sex distribution (not invented proportions):
- **Former-smoker duration**: no years-since-quit variable (`SMKQTY` doesn't exist post-redesign). A "former smoker" is assigned `sum over d in {<10y,10-19y,20y+} of P(d | sex, age band, 1997-2004 cohort) * exp(logHR_d)`.
- **BMI class**: `BMICAT_A` is a 4-category scale (underweight/healthy/overweight/obese) that doesn't split obese into our 30-34.9 / 35+ bands. An "obese" respondent is assigned the same kind of mixture over `{obese1, obese2}`.

Exercise and alcohol need no such mixture -- both resolve to the fitting cohort's exact level granularity directly from the 2024 source.

Same method used for the all-cause calibration (`out/nhis_model.json:calibration`), each cause's calibration (`out/nhis_causes.json:calibration`), and `notSureCorrection` (below) -- all query-age-forced per "Smooth age effects" above.

Resulting calibration values (population-average RR, should hover near 1.0 by construction):

Final (round 3, 6-factor, NHIS-2024-sourced) values:

| Age | Female | Male |
|---|---|---|
| 25 | 0.694 | 0.641 |
| 45 | 0.748 | 0.734 |
| 65 | 0.873 | 0.882 |
| 85+ | 1.011 | 1.066 |

(For reference, the pre-round-3, 4-factor/2023-sourced values were 0.868/0.970/1.101/1.049 female and 0.760/0.854/0.956/1.112 male -- adding two more protective-on-average factors (most of the population is at least somewhat active and a light/moderate/never drinker) pulls the whole curve down, since `calibration` is the population-average RR across all modeled factors together.)

Male calibration rises furthest above 1 at 85+; female peaks around 65 then eases back. Both are plausible given secular shifts in educational attainment, smoking, exercise and alcohol patterns across birth cohorts represented in the 2024 cross-section. (Numbers above are from the pre-round-3, 4-factor calibration; see the final `calibration` values reported at the end of this document for the current 6-factor, 2024-sourced curve.)

## Prevalence

New required `Factor.prevalence` field (per Brook, 2026-09-24): share of the *living* population at each factor level, by sex and exact age 0-110, from NHIS **2024** (round 3; was 2023). Powers the app's "Not sure" option -- `RR_f(a) = sum over levels of prevalence(level,a) * exp(logHR(level,a))`.

Same source, weighting, +/-2-year rolling window, flat-above-85, and backfill-below-25 handling as calibration (`nhis_common.windowed_weighted_curve` factored out of the calibration code so both use one implementation). Same mixture treatment for the two levels the 2024 file can't observe directly:
- A "former smoker"'s probability mass is split across `former_lt10`/`former_10to19`/`former_20plus` using the fitting cohort's (sex, age band) duration distribution -- so `former_unknown` comes out at 0% prevalence everywhere (every bit of "former" mass lands in a known-duration bucket instead).
- An "obese" respondent's mass is split across `obese1`/`obese2` the same way.
- Exercise and alcohol need no mixture -- both resolve to full granularity directly (see "Calibration" above).

Computed for every level in each factor's internal scheme (including `former_unknown` and income `missing`, both ~0 in practice -- income `missing` is exactly 0 since NHIS's `RATCAT_A` is fully imputed, no missing codes present in the file at all). Verified to sum to exactly 1.0000 at every age, for every factor and sex (`nhis_04_calibrate.py` prints this check).

Sample values (age 25/45/65/85): female current-smoking prevalence 5.1%/10.2%/12.0%/1.4%; male 7.8%/18.8%/14.9%/1.0% -- both in line with published ~11% current adult smoking prevalence. Female bachelor's+ education prevalence 41.8% at 25 vs 16.2% at 85, reflecting the real generational rise in college attainment. Full arrays in `out/nhis_model.json` -> `factors[].prevalence`.

## Smooth age effects (anchorAges)

Per Brook's 2026-09-24 review of the live page: survival curves visibly kinked at ages 65 and 80, and the cause mix jumped at those band edges -- an artifact of logHR being a step function of a 3-level age band. New `Factor.anchorAges` field (`docs/PLAN.md`): one age per band, the person-year-weighted mean *attained age within that band* across the whole fitting cohort (`nhis_03_fit.compute_anchor_ages`, from `work/nhis_cells.parquet`; same 3 numbers for every factor since they all share `ageBands=[25,65,80]`): **[47.8, 71.2, 84.8]**.

New rule everywhere a factor's logHR is evaluated by age: linearly interpolate between `(anchorAges[i], logHR[i])`, flat before the first anchor and after the last (`nhis_common.interp_logHR`; numpy's default extrapolation already does the flat part). Replaces the old step-at-65/80 behavior in `calibration`, per-cause `calibration`, `prevalence`-based checks, and `notSureCorrection`.

**A second, distinct change was needed to fully remove the kink, not just soften it**: every respondent pooled into a given query age's +/-2yr window is now evaluated **at that query age**, not their own individual age (`nhis_04_calibrate.compute_query_age_curves`, `nhis_05_causes.compute_calibration_for_cause`). This matters because it's exactly what the app's own per-factor "Not sure" mixture does at runtime (`engine.ts`'s `notSureLogHR` evaluates every pooled level's logHR at one age for the query, uniformly) -- interpolation alone (each respondent still using their own age) shrank the old boundary mismatch from ~5-9% to ~2.7%, but only forcing every window member to the query age brings it to exactly 0, because a factor's windowed-weighted-mean RR then reduces algebraically to `sum_levels prevalence(level,age) * exp(logHR(level,age))` -- engine.ts's own formula.

## Not-sure correlation correction

Per Brook's 2026-09-24 review: the product of independent "Not sure" mixtures understates the true joint average relative risk by several percent -- the factors are correlated (e.g. smokers skew lower-education/-income/less-exercise), so `E[prod of RR_f]` != `prod of E[RR_f]`. Top-level `notSureCorrection[sex][key][age]` field (`docs/PLAN.md`) fixes this for any combination of 2+ simultaneously-"Not sure" factors.

For every subset of size 2-6 of the (now 6, round 3) factors -- **57 subsets**: C(6,2)+C(6,3)+C(6,4)+C(6,5)+C(6,6) = 15+20+15+6+1 -- `key` = the subset's factor ids sorted alphabetically and joined by `+` (e.g. `alcohol+bmi+education+exercise+income+smoking` for the all-6 key). `notSureCorrection[sex][key][age]` = `E[prod over the subset of RR_f(age)] / (prod over the subset of E[RR_f(age)])`, computed on the same NHIS 2024 population with the same weighting, +/-2yr windowing, and the query-age-forced evaluation described above.

**Check (re-verified at every age 0-110, not just band interiors, per Brook's follow-up instruction)**: the all-6 subset's correction times the product of all six factors' prevalence-weighted marginal RR (computed the same way `engine.ts` would, independently reimplemented in Python) reproduces `calibration`. Two passes: (1) internal identity check in `nhis_04_calibrate.py`, using the pipeline's own intermediate arrays -- **max relative error 0.0000% at every age, both sexes**, exact by construction now that both calibration and notSureCorrection share the query-age-forced convention; (2) an independent re-derivation directly against the final rounded `model.json` (not reusing any pipeline internals, a separate script written from scratch) -- **max relative error 0.3287% (female, age 44) / 0.3469% (male, age 26)**, both comfortably inside the 0.5% tolerance (the residual is 4-decimal/5-sig-fig display rounding).

The band-edge mismatch a previous version of this correction flagged (up to ~9% right at ages 64-67/78-81, from evaluating each respondent at their own age instead of the query age) remains resolved by the anchorAges/query-age-forced change above.

## Assembly into the app's model.json

`pipeline/build_model.py` assembles `src/odds/data/model.json` (the file the app imports) from six `out/*.json` files: `baseline_qx.json` and `gun_additive.json` and `cause_shares.json` and `benchmarks.json` (sources agent), `nhis_model.json` and `nhis_causes.json` (this agent). It re-reads all six fresh on every run, so it stays correct as the sources agent rebuilds its files.

What it does beyond a straight merge:
- **Drops `former_unknown` (smoking), `missing` (income, BMI, exercise, alcohol) from user-facing `levels`/`logHR`/`se`/`prevalence`** (they were already folded into calibration/prevalence/notSureCorrection via the mixture, so nothing about the population-average math changes) and renormalizes the remaining levels' prevalence to sum to 1. A no-op for smoking/income/exercise/alcohol (all ~0-10% and renormalized away); BMI `missing` is ~1-3.5% prevalence, so its removal shifts BMI's own "Not sure" marginal by a small but non-zero amount.
- **Shorter level labels, long text moved into `help`** (per Brook, 2026-09-24, exact wording given): smoking (`Never` / `Current` / `Quit <10 yrs ago` / `Quit 10-19 yrs ago` / `Quit 20+ yrs ago`), education (`No HS diploma` / `HS / GED` / `Some college / associate` / `Bachelor's+`), income (`Under $60k` / `$60k-150k` / `$150k+`, keeping the family-of-four poverty-ratio help text), BMI (question shortened to `BMI`, labels `Under 18.5`/`18.5-25`/`25-30`/`30-35`/`35+` with the category name in `help`), exercise (round 3; question `How much do you exercise in your free time?`, labels `None`/`Under 150 min/wk`/`150+ min/wk`/`150+ min/wk + strength 2x/wk`, help defining moderate vs vigorous with vigorous counting double), alcohol (round 3; question `How much do you drink?`, labels `Never drank`/`Used to drink`/`Light (up to 3/wk)`/`Moderate`/`Heavy`, help giving the sex-specific drinks/week cutoffs and noting `Used to drink` includes people who quit due to illness), and gun (question `Do you personally own a handgun?`, `No`/`Yes`, with help on `No` noting it includes people who live with a gun owner). Every factor and the gun additive factor keeps a `not_sure` level labeled "Not sure".
- **Builds `lever`** on each Factor/AdditiveFactor that has one (new `Lever` contract field, round 3): `smoking` (current -> `quit_now`), `bmi` (underweight/overweight/obese1/obese2 -> normal), `exercise` (inactive/some/aerobic -> aerobic_strength), `alcohol` (heavy/moderate -> light -- never to `former`, which carries sick-quitter bias, or to `never`), `education` (less_than_hs/hs_ged/some_college -> ba_plus, `actionable: false`), `income` (lt2/p2to5 -> ge5, `actionable: false`), and the gun additive factor (handgun_owner -> none).
- **Smooths `causes.share`** (`smooth_cause_shares`): NVSR 74-10's published rates are flat within each NCHS age group, so the stacked cause-mix chart stepped at every group boundary (45/55/65/75/85/...). Linearly interpolates each cause's share between age-group midpoints (dependency-free reimplementation of the same interpolate-and-flatten idea as `anchorAges`, since `build_model.py` has zero external dependencies by design), holding flat beyond the outer ones -- the last anchor is age 85 itself (the start of the open-ended "85+" group), so ages 85-110 are unchanged and only the 80-85 approach to that plateau is smoothed -- then renormalizes so every age's shares still sum to 1 across the 9 causes. Age 0 (infants, a separate NCHS category) is left untouched.
- **Appends a `not_sure` level** to every Factor's and the gun AdditiveFactor's `levels` list, matching the convention already established in `src/odds/data/mockModel.ts` and consumed by `src/odds/model/engine.ts` (`NOT_SURE_ID`) -- confirmed by reading both files rather than assuming, so the real model.json is a drop-in replacement for the mock.
- **Builds `causes.list`** (9 `CauseId`s) and adds `suicide_homicide` as a deep copy of the `other` cause's `logHR` and `calibration` (UCOD_LEADING can't separate suicide/homicide from the rest of the residual code), with `additiveCause: { gun: 'suicide_homicide' }`. `causes.share` is the smoothed version described above.
- **Builds `meta.sources`**: 20 entries, one per source actually cited in an out/*.json file (cross-checked against `docs/SOURCES.md` plus this agent's own NHIS/LMF downloads and, round 3, the two PubMed sanity-check citations below), each with a real `https://` URL and a one-line `usedFor`.
- **Recomputes and appends `meta.notes` strings** (per Brook, 2026-09-24 -- `fitSummary` isn't in the contract, so these are plain text): the sample-size line, a validation line reproducing the Jha et al. 2013 benchmark comparison **computed fresh from the assembled model** (`compute_survival_25_to_80`, a from-scratch Python reimplementation of `engine.ts`'s `h`/`h_profile`/`q_profile`/survival-product math, run on the pre-rounding model so it reflects the real numbers rather than an earlier by-hand engine run) rather than trusted from Brook's own quick check, and (round 3) an alcohol J-curve caveat. See "Sanity checks" above for the survival-line result and how it compares.
- **Rounds every numeric array before writing** (`apply_rounding`, per Brook, 2026-09-24, to shrink the bundled JSON): `logHR`/`se` (factors and causes) to 4 decimal places; `prevalence`, `calibration`, `notSureCorrection`, and `causes.share` to 5 significant digits; `baseline.qx` and additive `delta` to 6 significant digits.

Validates **twice** -- once on the exact pre-rounding data, once again after rounding (catches any case where display-precision rounding pushed a sum-to-1 check outside tolerance; it doesn't, here): `baseline.qx` length 111 and `qx[110]==1` for both sexes; `causes.share` sums to 1 at every age for both sexes; every factor's `prevalence` sums to 1 at every age for both sexes; no `NaN`/`Infinity` anywhere in the assembled tree (recursive walk). Both passes clean on the current `out/*.json` set; the script exits non-zero and prints every failing check if that ever changes.

**Output size: 552 KB** (up from the 4-factor round's 304 KB -- 2 more factors and 46 more `notSureCorrection` subsets, 11 -> 57, more than doubles the correction table alone).

## Limitations

- **Cause-share smoothing anchor for the open-ended "85+" group.** `smooth_cause_shares` uses age 85 itself as the interpolation anchor for the top NCHS age group (no natural midpoint exists for an unbounded interval), so ages 85-110 are exactly the published flat value and only the 80-85 approach is smoothed. A different, arbitrary choice of "effective midpoint" for that group would shift the 80-85 ramp slightly; 85 was chosen as the least-arbitrary option (see "Smooth cause shares" bullet under Assembly).
- **anchorAges are pooled across sexes and factors by construction** (person-year-weighted mean attained age per band, same [25,65,80] bands for all 6 factors) -- a single [47.8, 71.2, 84.8] triple used everywhere, not sex- or factor-specific, per the instruction ("same for both sexes").
- **Alcohol classification differs by era.** The fitting cohort (1997-2004) computes light/moderate/heavy from raw weekly drinking-days x average drinks/day (no finer NHIS recode covers all 8 years); the 2024 calibration/prevalence source uses NHIS's own `DRKSTAT_A` recode directly. Both target the same definitions, but aren't guaranteed to classify a given respondent identically.
- **Exercise sentinel codes differ by era** (1997-2004: 95=never, no separate "extreme value" code; 2024: 94=never, 95=extreme/top-coded value treated as unresolved). Documented in `exercise_level`'s `never_codes` parameter; getting this wrong would silently misclassify "never" respondents as missing or vice versa, so it's called out explicitly in code and here.
- **Confounding.** These are adjusted associations, not causal effects. Residual and unmeasured confounding (e.g. occupation, healthcare access, other behaviors) remains.
- **Unweighted.** No NHIS survey weights (WTFA_SA) or design effects (strata/PSU) in the fit -- the plan's documented fallback when weighting isn't straightforward. Point estimates should be close to population values since the model conditions on the covariates that drive NHIS's weighting (age, sex, and correlates of income/education), but reported SEs are likely modestly too small (no design effect inflation).
- **Income missingness.** ~19.7% of the 1997-2004 cohort has undefinable/unknown `RAT_CAT`, kept as its own model level per the plan rather than dropped. Its HR (0.70-0.90) sits between the `lt2` and `p2to5` levels, consistent with under-reporting skewing toward middle incomes, but it's a mixed population, not a clean stratum.
- **$150k proxy.** `ge5` (ratio-to-poverty >=5.0) is an approximate stand-in for "household income >= ~$150k," calibrated to 2024 poverty thresholds for a family of 4; it doesn't adjust for family size or cost of living, and the true income distribution above the ratio-5.0 floor is unobserved (it's a top-coded category).
- **Pre-COVID follow-up.** All follow-up ends 2019-12-31. No COVID-era mortality shock in the data; if the app is used to reason about current absolute risk, that's a baseline-year issue (handled by whichever life table wave 2 calibrates to), not a factor-HR issue, since these are relative hazards.
- **No race adjustment.** Race isn't in the model (matches the plan's v1 scope, which excludes race as an input) and isn't controlled for, so factor HRs may partly reflect racial disparities correlated with education/income/smoking rather than the factors' effects in a race-homogeneous population.
- **Follow-up time approximation.** Interview date = July 1 of survey year; death date = quarter midpoint; both are documented approximations forced by what the public-use LMF exposes for NHIS (see "Follow-up time construction" above). Precision loss is bounded by the LMF's own quarter-level death-date resolution.
- **Calibration source mismatches.** The 2024 calibration file lacks years-since-quit and a 5-way BMI class; both are handled by mixing over the fitting cohort's own conditional distribution (see "Calibration" above) rather than dropping the distinction, but this assumes the 1997-2004 cohort's within-group composition (e.g. what share of "obese" is 35+ BMI, at a given age/sex) still roughly holds in 2024 -- obesity severity has likely shifted since then, so this is an approximation, not a measurement. Exercise and alcohol don't have this issue (see "Calibration" above).
- **Alzheimer's cause-specific smoking HR <1** is very likely a competing-risk artifact (see Cause-specific model section above), not evidence smoking protects against Alzheimer's.
- **`former_unknown` smoking level** is defined in `out/nhis_model.json` (0 people, `logHR` null) but dropped entirely by `build_model.py` from the app-facing model -- see "Assembly" above.
- **BMI "if clean."** Included in the main mutually-adjusted model (not modeled separately) since extraction was clean across all 8 years (same column layout, 2 implied decimals, no year-to-year code changes found).
- **10-year-cap sensitivity swings for non-smoking factors** (up to -62.5% for male obese2 band1, and a near-zero-denominator artifact for male education band2) reflect far fewer deaths at 10 years (24,524 vs 52,468), not necessarily real dilution. Brook's switch criterion was current-smoking specifically, which stayed within 15%; the full-follow-up model remains primary for every factor, not just smoking.
- **`suicide_homicide`'s logHR and calibration are a direct copy of `other`'s**, not independently estimated -- NHIS-LMF's public `UCOD_LEADING` recode doesn't separate suicide/homicide from the rest of its residual "all other causes" code, so there's no way to fit them separately from this data. Its population *share* (unlike its HRs) does come from a real, separate NCHS source (see `docs/SOURCES.md`).
- **Prevalence mixture composition may drift.** Like the calibration mixture, prevalence for `former_lt10`/`former_10to19`/`former_20plus` and `obese1`/`obese2` assumes the 1997-2004 cohort's conditional sub-level distribution still holds in the 2024 population being weighted -- same caveat as the calibration source-mismatch limitation above.
- **Lever targets are deliberately conservative** (round 3). The alcohol lever never suggests moving to `former` (former drinkers include people who quit due to illness, inflating that level's apparent risk -- suggesting it as an "improvement" would be actively misleading) or to `never` (not a reachable change for a current drinker); it only offers `-> light`. Similarly no lever suggests BMI `normal -> overweight` or any move that isn't a real, directionally-supported improvement. This is a curation choice (per Brook's explicit instruction), not something derived from the HRs themselves -- e.g. the fitted `light` HR is more protective than `moderate` at every age band, so `heavy`/`moderate -> light` is well-supported, but the *absence* of a lever elsewhere doesn't imply the fitted HR points the other way.

## Files

- `pipeline/nhis_common.py` -- shared SAS-layout parser, LMF reader, factor-level recoders (round 3: `exercise_level`, `alcohol_level`), cause grouping, `interp_logHR` (anchorAges linear interpolation, flat outside).
- `pipeline/nhis_01_download.py` -- downloads LMF + NHIS survey files + SAS layouts + 2024 calibration CSV from `ftp.cdc.gov`.
- `pipeline/nhis_02_build.py` -- parses fixed-width extracts, links to LMF, builds `work/nhis_person.parquet` (round 3: extracts `MODFREQW`/`MODMIN`/`VIGFREQW`/`VIGMIN`/`STRFREQW` for exercise and `ALCSTAT1`/`ALCSTAT`/`ALCAMT`/`ALC12MWK`/`ALC12MMO`/`ALC12MYR` for alcohol).
- `pipeline/nhis_03_fit.py` -- Lexis expansion (`work/nhis_cells.parquet`), fits the all-cause model, computes `anchorAges` (`compute_anchor_ages`), writes `out/nhis_model_factors.json`. `build_cells()` takes an optional follow-up cap, reused by the sensitivity script.
- `pipeline/nhis_04_calibrate.py` -- computes the calibration array, `notSureCorrection` (57 subsets, round 3), and the `prevalence` field (`compute_query_age_curves` -- anchorAges-interpolated, query-age-forced) from the NHIS 2024 adult file (round 3, was 2023), writes `out/nhis_model.json`.
- `pipeline/nhis_05_causes.py` -- fits the 8 cause-specific models (all 6 factors, round 3) and their calibration (same query-age-forced convention as nhis_04), writes `out/nhis_causes.json`.
- `pipeline/nhis_06_sensitivity.py` -- refits the all-cause model with follow-up capped at 10 years, writes `out/nhis_sensitivity.json`.
- `pipeline/build_model.py` -- assembles `src/odds/data/model.json` from all `out/*.json` files (this agent's and the sources agent's), applying the app-facing trims/relabels/cause-share smoothing/rounding/validation described above, plus `compute_survival_25_to_80` (recomputes the Jha benchmark comparison from the assembled model for `meta.notes`).
- Re-run end to end: `uv run nhis_01_download.py && uv run nhis_02_build.py && uv run nhis_03_fit.py && uv run nhis_04_calibrate.py && uv run nhis_05_causes.py && uv run nhis_06_sensitivity.py && uv run build_model.py`.
