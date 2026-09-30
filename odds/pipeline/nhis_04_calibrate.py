# /// script
# requires-python = ">=3.11"
# dependencies = ["pandas>=2.0", "numpy", "pyarrow"]
# ///
"""
Calibration array: for each sex and exact age 0..110, the population-
weighted mean relative risk E[exp(sum of that person's factor logHRs)]
among NHIS 2024 adult respondents in a +/-2yr window around that age, across
all 6 factors (smoking, education, income, bmi, exercise, alcohol --
exercise and alcohol added round 3, Brook 2026-09-24).

Calibration source (round 3): 2023 NHIS has neither exercise nor alcohol.
Checked 2022 and 2024 -- both have exercise (MODFREQW_A/MODMIN_A/
VIGFREQW_A/VIGMIN_A/STRFREQW_A, same shape as the fitting variables, just
renamed with an _A suffix and slightly different sentinel codes) and
alcohol (renamed from the legacy ALC* prefix to DRK*; DRKSTAT_A is a
10-category recode -- lifetime abstainer / former infrequent / former
regular / former unknown-frequency / current infrequent / current light /
current moderate / current heavier / current unknown-level / status
unknown -- that maps directly onto our never/former/light/moderate/heavy/
missing scheme with no mixture needed, unlike smoking/BMI). No BRFSS
fallback was necessary. Used 2024 as the more recent of the two.

Per Brook, 2026-09-24 (two changes together, PLAN.md Factor.anchorAges):
1. Each factor's logHR is no longer a step function of a 3-level age band
   -- it's linearly interpolated between (anchorAges[i], logHR[i]) and flat
   outside (anchorAges computed in nhis_03_fit.py as the person-year-
   weighted mean attained age within each band).
2. Every respondent pooled into a given query age's window is evaluated
   AT THAT QUERY AGE, not their own individual age (compute_query_age_curves
   below). This matters because it's exactly what the app's own per-factor
   "Not sure" mixture does (engine.ts's notSureLogHR evaluates every level's
   logHR at one band/age for the query, uniformly) -- matching that
   convention here is what actually removes the old band-edge mismatch
   between `calibration` and the app's runtime marginal (a previous version
   of this script, which used each respondent's own age, still showed a
   several-percent gap at ages 64-66/79-81 even after adding interpolation,
   because interpolated-at-your-own-age and interpolated-at-the-query-age
   aren't the same thing 2 years out from an anchor). With every window
   member forced to the query age, a single factor's windowed-weighted-mean
   RR reduces algebraically to sum_levels prevalence(level,age) *
   exp(logHR(level,age)) -- engine.ts's own formula -- so they now agree by
   construction, not just approximately.

The NHIS redesign CSV doesn't carry years-since-quit for former smokers
(SMKQTY doesn't exist post-redesign) or the 5-way BMI class (only a
4-category BMICAT_A that merges our obese1/obese2 split). For both, we mix
over the sub-levels using each sub-level's share among the *fitting*
cohort (1997-2004 NHIS-LMF), conditional on sex and a discrete age band
(the query age's band, per point 2 above) -- that weighting bucket is a
separate, coarser mechanism for an unobservable split, distinct from the
logHR-interpolation change. Exercise and alcohol need no such mixture: the
2024 calibration source resolves both to the same granularity as the
fitting cohort directly (see "Calibration source" above).

Also computes `notSureCorrection[sex][key][age]`: for every subset of 2+ of
the 6 factors (57 subsets: C(6,2)+C(6,3)+C(6,4)+C(6,5)+C(6,6) = 15+20+15+6+1,
key = sorted ids joined by '+'), the ratio E[prod of that subset's RR] /
(prod of each factor's own marginal E[RR]), same query-age-forced windowing
as calibration. Factors are correlated, so multiplying independent
per-factor "Not sure" mixtures understates/overstates the true joint
average by a few percent; this correction fixes that when 2+ factors are
simultaneously "Not sure". Verified at the end of this script, at every age
0-110 (not just band interiors): the all-6 correction times the product of
all 6 factors' prevalence-weighted marginals (computed the same way
engine.ts would) reproduces `calibration` within 0.5% everywhere.

Usage:
    uv run nhis_04_calibrate.py

Reads out/nhis_model_factors.json, work/nhis_person.parquet, and the 2024
NHIS adult CSV. Writes out/nhis_model.json (factors + calibration +
notSureCorrection + fit).
"""
import os
import sys
import json
import zipfile
import itertools

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nhis_common import (
    RAW, WORK, OUT, income_level, age_band_index, FACTOR_LEVELS, ALL_FACTOR_IDS,
    interp_logHR, exercise_level,
)

MAXAGE = 110
# Per Brook, 2026-09-24 (round 3): the 2023 NHIS adult file has neither
# exercise nor alcohol. Checked 2022 and 2024 -- both have exercise
# (MODFREQW_A/MODMIN_A/VIGFREQW_A/VIGMIN_A/STRFREQW_A) AND alcohol (renamed
# from ALC* to DRK* in the redesign: DRKSTAT_A is a 10-category recode, a
# direct superset of our never/former/light/moderate/heavy scheme -- no
# BRFSS fallback needed). Used 2024, the more recent of the two.
CALIB_YEAR = 2024


def windowed_weighted_curve(sub: pd.DataFrame, value_col: str, weight_col: str = "WTFA_A") -> np.ndarray:
    """Pool a +/-2-year age window per exact age 25-84, weighted mean of
    value_col; flat above 85 (NHIS top-codes AGEP_A there) using the top-code
    pool; backfill ages 0-24 with the age-25 value. Same windowing used for
    both calibration (value_col='rr') and prevalence (value_col=an
    indicator column)."""
    curve = np.zeros(MAXAGE + 1)
    for age in range(25, 85):
        window = sub[(sub["AGEP_A"] >= age - 2) & (sub["AGEP_A"] <= age + 2)]
        w = window[weight_col]
        if w.sum() > 0:
            curve[age] = float((window[value_col] * w).sum() / w.sum())
    top = sub[sub["AGEP_A"] >= 85]
    w = top[weight_col]
    top_val = float((top[value_col] * w).sum() / w.sum()) if w.sum() > 0 else curve[84]
    for age in range(85, MAXAGE + 1):
        curve[age] = top_val
    for age in range(0, 25):
        curve[age] = curve[25]
    return curve


def educ_level_2023(code):
    """Name kept for backward compatibility (nhis_05_causes.py imports it);
    codes are identical in the 2022-2024 NHIS redesign years."""
    if pd.isna(code):
        return None
    c = int(code)
    if 0 <= c <= 2:
        return "less_than_hs"
    if 3 <= c <= 4:
        return "hs_ged"
    if 5 <= c <= 7:
        return "some_college"
    if 8 <= c <= 10:
        return "ba_plus"
    return None


def alcohol_level_from_drkstat(code):
    """DRKSTAT_A (2024 NHIS redesign, renamed from the legacy ALC7STAT/
    ALCSTAT scheme): 01 lifetime abstainer, 02/03/04 former (infrequent/
    regular/unknown frequency), 05/06 current infrequent/light, 07 current
    moderate, 08 current heavier, 09/10 unknown level or status. Maps
    directly onto our never/former/light/moderate/heavy/missing scheme --
    no mixture needed (unlike the fitting cohort, which has to derive this
    from raw quantity/frequency for years without a finer recode)."""
    if pd.isna(code):
        return "missing"
    c = int(code)
    if c == 1:
        return "never"
    if c in (2, 3, 4):
        return "former"
    if c in (5, 6):
        return "light"
    if c == 7:
        return "moderate"
    if c == 8:
        return "heavy"
    return "missing"  # 09 current-unknown-level, 10 status unknown


def load_calib_adult() -> pd.DataFrame:
    zpath = os.path.join(RAW, str(CALIB_YEAR), f"adult{str(CALIB_YEAR)[2:]}csv.zip")
    cols = [
        "AGEP_A", "SEX_A", "SMKCIGST_A", "EDUCP_A", "RATCAT_A", "BMICAT_A", "WTFA_A",
        "MODFREQW_A", "MODMIN_A", "VIGFREQW_A", "VIGMIN_A", "STRFREQW_A", "DRKSTAT_A",
    ]
    with zipfile.ZipFile(zpath) as zf:
        member = [n for n in zf.namelist() if n.lower().endswith(".csv")][0]
        with zf.open(member) as fh:
            df = pd.read_csv(fh, usecols=cols)
    df = df[df["AGEP_A"] <= 85].copy()  # drop 97/99 refused/DK sentinel "ages"
    df["sex"] = np.where(df["SEX_A"] == 1, "male", np.where(df["SEX_A"] == 2, "female", None))
    df["education"] = df["EDUCP_A"].apply(educ_level_2023)
    df["income"] = df["RATCAT_A"].apply(income_level)
    # exercise: same weekly-moderate-equivalent-minutes rule as the fitting
    # cohort, but the 2024 redesign uses different sentinel codes (94=never,
    # 96=unable -> 0; 95=extreme/top-coded value -> unresolved, unlike the
    # 1997-2004 scheme where 95 means never) -- see exercise_level's
    # never_codes parameter.
    df["exercise"] = df.apply(
        lambda r: exercise_level(r["MODFREQW_A"], r["MODMIN_A"], r["VIGFREQW_A"], r["VIGMIN_A"], r["STRFREQW_A"],
                                  never_codes=(0, 94, 96)),
        axis=1)
    df["alcohol"] = df["DRKSTAT_A"].apply(alcohol_level_from_drkstat)
    df = df.dropna(subset=["sex", "education"])
    return df


# kept for nhis_05_causes.py, which historically imported this name
load_2023_adult = load_calib_adult


def subgroup_weights(person: pd.DataFrame):
    """From the fitting cohort, P(sub-level | coarse group, sex, ageband) for
    (a) former-smoker duration and (b) obese class."""
    p = person.copy()
    p["ageband"] = age_band_index(p["age_p"].to_numpy())

    former = p[p["smoking"].isin(["former_lt10", "former_10to19", "former_20plus"])]
    former_w = (
        former.groupby(["sex", "ageband", "smoking"], observed=True).size()
        .groupby(level=[0, 1], group_keys=False).apply(lambda s: s / s.sum())
    )

    obese = p[p["bmi"].isin(["obese1", "obese2"])]
    obese_w = (
        obese.groupby(["sex", "ageband", "bmi"], observed=True).size()
        .groupby(level=[0, 1], group_keys=False).apply(lambda s: s / s.sum())
    )
    return former_w, obese_w


def rr_for_group(sex, age, anchor_ages, factor_logHR, level, former_w, obese_w, weight_band, factor_id=None):
    """exp(logHR) for one factor level at a continuous age, with logHR
    linearly interpolated between (anchorAges[i], logHR[i]) and flat outside
    (per Brook, 2026-09-24 -- PLAN.md Factor.anchorAges, removes the old
    band-edge kink). Mixes over sub-levels for smoking's 'former' or bmi's
    'obese' when the source data can't distinguish them, using each
    sub-level's share of the *discrete* (sex, age-band) bucket `weight_band`
    from the fitting cohort -- that bucketing is a separate, coarser
    mechanism for an unobservable split and is untouched by the anchor-age
    interpolation change, which only concerns how logHR itself varies with
    age. `factor_id` disambiguates alcohol's real 'former' level (a direct,
    fully-resolved level -- no mixture) from smoking's coarse 'former'."""
    if factor_id == "smoking" and level == "former":
        total = 0.0
        for sub in ("former_lt10", "former_10to19", "former_20plus"):
            w = former_w.get((sex, weight_band, sub), 0.0)
            if w == 0:
                continue
            lh = interp_logHR(age, anchor_ages, factor_logHR[sex].get(sub))
            if lh is None:
                continue
            total += w * np.exp(lh)
        return total if total > 0 else 1.0
    if factor_id == "bmi" and level == "obese":
        total = 0.0
        for sub in ("obese1", "obese2"):
            w = obese_w.get((sex, weight_band, sub), 0.0)
            if w == 0:
                continue
            lh = interp_logHR(age, anchor_ages, factor_logHR[sex].get(sub))
            if lh is None:
                continue
            total += w * np.exp(lh)
        return total if total > 0 else 1.0
    lh = interp_logHR(age, anchor_ages, factor_logHR[sex].get(level))
    return np.exp(lh) if lh is not None else 1.0


def compute_query_age_curves(sub, sex, factors, active_factors, factor_col, former_w, obese_w, anchor_ages):
    """For each exact query age, evaluate every respondent in the +/-2yr
    window's logHR AT THE QUERY AGE (not their own age) -- per Brook,
    2026-09-24, this is what makes `calibration` and `notSureCorrection`
    consistent with the app's own runtime "Not sure" mixture, which always
    evaluates a query age's logHR uniformly across whichever population it's
    averaging over. Since every respondent in a window now gets the SAME
    age for interpolation, only their (categorical) *level* differs, so the
    windowed weighted mean of one factor's RR at a query age reduces
    algebraically to sum_levels prevalence(level,age)*exp(logHR(level,age))
    -- exactly engine.ts's notSureLogHR formula -- which is why this
    approach (not respondent-own-age) removes the boundary mismatch a
    previous version of this script flagged.

    Returns (calibration_curve, not_sure_correction) for one sex, where
    not_sure_correction is {key: [111 values]} for all 2+ -factor subsets.
    """
    distinct_levels = {fid: sub[factor_col[fid]].dropna().unique().tolist() for fid in active_factors}
    subset_keys = []
    for k in range(2, len(active_factors) + 1):
        subset_keys += list(itertools.combinations(sorted(active_factors), k))

    calibration = np.zeros(MAXAGE + 1)
    marginal = {fid: np.zeros(MAXAGE + 1) for fid in active_factors}
    joint = {"+".join(s): np.zeros(MAXAGE + 1) for s in subset_keys}

    def eval_window(window, query_age):
        w = window["WTFA_A"].to_numpy(dtype=float)
        wsum = w.sum()
        if wsum <= 0:
            return None
        band = int(age_band_index(np.array([query_age]))[0])
        rr_cols = {}
        for fid in active_factors:
            table = {lvl: rr_for_group(sex, query_age, anchor_ages[fid], factors[fid]["logHR"],
                                        lvl, former_w, obese_w, band, factor_id=fid)
                     for lvl in distinct_levels[fid]}
            rr_cols[fid] = window[factor_col[fid]].map(table).to_numpy(dtype=float)
        return rr_cols, w, wsum

    def fill_age(age, rr_cols, w, wsum):
        prod_all = np.prod([rr_cols[f] for f in active_factors], axis=0)
        calibration[age] = (prod_all * w).sum() / wsum
        for fid in active_factors:
            marginal[fid][age] = (rr_cols[fid] * w).sum() / wsum
        for s in subset_keys:
            key = "+".join(s)
            prod_s = np.prod([rr_cols[f] for f in s], axis=0)
            joint[key][age] = (prod_s * w).sum() / wsum

    for age in range(25, 85):
        window = sub[(sub["AGEP_A"] >= age - 2) & (sub["AGEP_A"] <= age + 2)]
        res = eval_window(window, age)
        if res is not None:
            fill_age(age, *res)

    top = sub[sub["AGEP_A"] >= 85]
    res = eval_window(top, 85)
    if res is not None:
        fill_age(85, *res)
    for age in range(86, MAXAGE + 1):
        calibration[age] = calibration[85]
        for fid in active_factors:
            marginal[fid][age] = marginal[fid][85]
        for s in subset_keys:
            key = "+".join(s)
            joint[key][age] = joint[key][85]

    for age in range(0, 25):
        calibration[age] = calibration[25]
        for fid in active_factors:
            marginal[fid][age] = marginal[fid][25]
        for s in subset_keys:
            key = "+".join(s)
            joint[key][age] = joint[key][25]

    not_sure_correction = {}
    for s in subset_keys:
        key = "+".join(s)
        marg_prod = np.prod([marginal[f] for f in s], axis=0)
        not_sure_correction[key] = (joint[key] / marg_prod).tolist()

    return calibration.tolist(), not_sure_correction


def main():
    with open(os.path.join(OUT, "nhis_model_factors.json")) as f:
        model = json.load(f)
    factors = {f["id"]: f for f in model["factors"]}

    person = pd.read_parquet(os.path.join(WORK, "nhis_person.parquet"))
    former_w, obese_w = subgroup_weights(person)

    df = load_calib_adult()

    # SMKCIGST_A: 1,2=current; 3=former (duration unknown -> mix); 4=never; 5,9=unknown -> excluded
    smk = df["SMKCIGST_A"]
    smoking_coarse = pd.Series(np.select(
        [smk.isin([1, 2]), smk == 3, smk == 4],
        ["current", "former", "never"], default=None), index=df.index)
    df = df[smoking_coarse.notna()].copy()
    df["smoking_coarse"] = smoking_coarse[df.index]

    # BMICAT_A: 1=underweight,2=healthy,3=overweight,4=obese(mix),9=unknown
    bcat = df["BMICAT_A"]
    bmi_coarse = pd.Series(np.select(
        [bcat == 1, bcat == 2, bcat == 3, bcat == 4],
        ["underweight", "normal", "overweight", "obese"], default="missing"), index=df.index)
    df["bmi_coarse"] = bmi_coarse
    # exercise/alcohol are already fully-resolved level ids (load_calib_adult),
    # no coarse/mixture layer needed -- DRKSTAT_A and the weekly-equivalent-
    # minutes computation are both granular enough to match our scheme directly.

    factor_col = {
        "smoking": "smoking_coarse", "education": "education", "income": "income", "bmi": "bmi_coarse",
        "exercise": "exercise", "alcohol": "alcohol",
    }
    active_factors = [fid for fid in ALL_FACTOR_IDS if fid in factors]
    anchor_ages = {fid: factors[fid]["anchorAges"] for fid in active_factors}
    print(f"active_factors ({len(active_factors)}): {active_factors}")

    calibration = {}
    not_sure_correction = {}
    for sex in ("female", "male"):
        sub = df[df["sex"] == sex]
        calib_curve, nsc = compute_query_age_curves(
            sub, sex, factors, active_factors, factor_col, former_w, obese_w, anchor_ages)
        calibration[sex] = calib_curve
        not_sure_correction[sex] = nsc

    # ---- prevalence: share of the living population at each factor level,
    # by sex and exact age. Mirrors the calibration mixture handling: a 2024
    # "former" smoker's probability mass is split across former_lt10/
    # former_10to19/former_20plus using the fitting cohort's (sex, age band)
    # duration distribution; a 2024 "obese" respondent's mass is split across
    # obese1/obese2 the same way. Levels not directly observable in 2024
    # (former_unknown) come out at 0 -- every 2024 "former" respondent's mass
    # is redistributed into the three known-duration levels instead of
    # parked in "unknown". ----
    prevalence = {}
    coarse_col = factor_col
    for factor_id, levels in FACTOR_LEVELS.items():
        if factor_id not in active_factors:
            continue
        col = coarse_col[factor_id]
        prevalence[factor_id] = {}
        for sex in ("female", "male"):
            sub = df[df["sex"] == sex].copy()
            ageband_out = age_band_index(np.arange(MAXAGE + 1))  # band as a function of OUTPUT age
            level_curves = {lvl: np.zeros(MAXAGE + 1) for lvl in levels}

            # direct (non-mixed) coarse levels present in this factor's scheme
            direct_levels = [lvl for lvl in levels if lvl not in
                              ("former_lt10", "former_10to19", "former_20plus", "former_unknown",
                               "obese1", "obese2")]
            for lvl in direct_levels:
                sub[f"_ind_{lvl}"] = (sub[col] == lvl).astype(float)
                level_curves[lvl] = windowed_weighted_curve(sub, f"_ind_{lvl}")

            if factor_id == "smoking":
                sub["_ind_former"] = (sub[col] == "former").astype(float)
                former_share = windowed_weighted_curve(sub, "_ind_former")
                for a in range(MAXAGE + 1):
                    band = int(ageband_out[a])
                    for lvl in ("former_lt10", "former_10to19", "former_20plus"):
                        level_curves[lvl][a] = former_share[a] * former_w.get((sex, band, lvl), 0.0)
                # former_unknown stays 0 -- see docstring above

            if factor_id == "bmi":
                sub["_ind_obese"] = (sub[col] == "obese").astype(float)
                obese_share = windowed_weighted_curve(sub, "_ind_obese")
                for a in range(MAXAGE + 1):
                    band = int(ageband_out[a])
                    for lvl in ("obese1", "obese2"):
                        level_curves[lvl][a] = obese_share[a] * obese_w.get((sex, band, lvl), 0.0)

            prevalence[factor_id][sex] = {lvl: level_curves[lvl].tolist() for lvl in levels}

    for fd in model["factors"]:
        if fd["id"] in prevalence:
            fd["prevalence"] = prevalence[fd["id"]]

    # ---- Re-verify the all-"Not sure" identity at EVERY age (not just band
    # interiors, per Brook, 2026-09-24): reconstruct calibration the same
    # way the app will at runtime -- notSureCorrection[all-4 key][age] times
    # the product of each factor's own prevalence-weighted "Not sure" RR
    # (engine.ts's notSureLogHR, reimplemented here) -- and compare to
    # `calibration` directly. ----
    if len(active_factors) >= 2:
        all4_key = "+".join(sorted(active_factors))
        factors_list = model["factors"]
        for sex in ("female", "male"):
            worst = 0.0
            worst_age = None
            for age in range(MAXAGE + 1):
                marg_prod = 1.0
                for fac in factors_list:
                    if fac["id"] not in active_factors:
                        continue
                    prev = fac["prevalence"][sex]
                    aa = fac["anchorAges"]
                    logHR = fac["logHR"][sex]
                    num, den = 0.0, 0.0
                    for lvl in FACTOR_LEVELS[fac["id"]]:
                        if lvl not in prev:
                            continue
                        p = prev[lvl][age]
                        if lvl == fac["reference"]:
                            rr = 1.0
                        else:
                            lh = interp_logHR(age, aa, logHR.get(lvl))
                            rr = np.exp(lh) if lh is not None else 1.0
                        num += p * rr
                        den += p
                    if den > 0:
                        marg_prod *= (num / den)
                reconstructed = not_sure_correction[sex][all4_key][age] * marg_prod
                rel_err = abs(reconstructed - calibration[sex][age]) / calibration[sex][age]
                if rel_err > worst:
                    worst, worst_age = rel_err, age
            status = "PASS" if worst < 0.005 else "FAIL"
            print(f"notSureCorrection check ({sex}, all-{len(active_factors)} x prevalence-weighted marginals vs calibration, "
                  f"every age 0-{MAXAGE}): max relative error = {worst:.4%} at age {worst_age} ({status} < 0.5%)")

    model["calibration"] = calibration
    model["notSureCorrection"] = not_sure_correction
    model["meta"] = {
        "calibration_source": f"NHIS {CALIB_YEAR} adult CSV (public-use), person weight WTFA_A",
        "prevalence_source": f"NHIS {CALIB_YEAR} adult CSV (public-use), person weight WTFA_A; "
                              f"same +/-2yr age window as calibration",
        "notSureCorrection_source": f"NHIS {CALIB_YEAR} adult CSV (public-use), person weight WTFA_A; "
                                     f"same +/-2yr age window as calibration",
    }
    out_path = os.path.join(OUT, "nhis_model.json")
    with open(out_path, "w") as f:
        json.dump(model, f, indent=2)
    print(f"Wrote {out_path}")
    for sex in ("female", "male"):
        c = calibration[sex]
        print(f"{sex}: age25={c[25]:.3f} age45={c[45]:.3f} age65={c[65]:.3f} age85={c[85]:.3f} age110={c[110]:.3f}")

    print("\n-- prevalence sum-to-1 check (should be ~1.0 at every age) --")
    for factor_id, by_sex in prevalence.items():
        for sex, by_level in by_sex.items():
            arrs = np.array(list(by_level.values()))  # levels x ages
            totals = arrs.sum(axis=0)
            print(f"  {factor_id:10s} {sex:7s} min={totals.min():.4f} max={totals.max():.4f} "
                  f"age45={totals[45]:.4f} age70={totals[70]:.4f}")


if __name__ == "__main__":
    main()
