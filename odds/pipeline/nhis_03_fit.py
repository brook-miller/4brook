# /// script
# requires-python = ">=3.11"
# dependencies = ["pandas>=2.0", "numpy", "statsmodels", "pyarrow"]
# ///
"""
Lexis-split NHIS-LMF person records into 1-year attained-age person-time
cells, collapse to (sex x attained age x calendar year x covariate pattern)
cells with deaths and person-years (including a per-cause death count, used
later by nhis_05_causes.py), then fit one mutually-adjusted Poisson GLM per
sex: 5-year age-dummy baseline + linear calendar-year term + smoking/
education/income/BMI/exercise/alcohol main effects (round 3, Brook
2026-09-24: exercise and alcohol added, same spec), each fully interacted
with a 3-level age band ([25,65), [65,80), [80,+)) so every factor level
gets its own logHR per band.

Follow-up time construction (documented limitation -- see docs/MODEL.md):
the public-use NHIS-LMF gives NHIS only DODQTR/DODYEAR (quarter-year of
death), not person-months, and interview quarter (INTV_QRT) was dropped from
public NHIS files starting in 2004. To keep every survey year on the same
footing we approximate every interview date as July 1 of the survey year and
every death date as the midpoint of its reported quarter, and censor the
assumed-alive at 2019-12-31 (the LMF's public follow-up end).

Usage:
    uv run nhis_03_fit.py

Reads work/nhis_person.parquet. Writes:
    work/nhis_cells.parquet       (Lexis cells, reused by nhis_05_causes.py)
    out/nhis_model_factors.json   (factors block + fit stats + sanity checks)
"""
import os
import sys
import json

import numpy as np
import pandas as pd
import statsmodels.api as sm

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nhis_common import (
    WORK, OUT, FACTOR_LEVELS, FACTOR_REFERENCE, AGE_BANDS, age_band_index,
    UCOD_TO_CAUSE, CAUSES, ALL_FACTOR_IDS,
)

os.makedirs(OUT, exist_ok=True)

QTR_FRAC = {1: 0.125, 2: 0.375, 3: 0.625, 4: 0.875}
FOLLOWUP_END = 2020.0  # 2019-12-31 approx


def ragged_arange(counts: np.ndarray):
    total = int(counts.sum())
    ids = np.repeat(np.arange(len(counts)), counts)
    starts = np.cumsum(counts) - counts
    pos = np.arange(total) - np.repeat(starts, counts)
    return ids, pos


def build_cells(max_followup_years: float | None = None) -> pd.DataFrame:
    """max_followup_years: if set (e.g. 10.0 for the sensitivity check),
    administratively censor everyone at that many years after interview --
    a death that actually occurred later becomes a censored (non-event) at
    the cap, it is not counted as a death at the truncated end."""
    df = pd.read_parquet(os.path.join(WORK, "nhis_person.parquet"))
    n = len(df)

    interview_time = df["srvy_yr"].to_numpy(dtype=float) + 0.5
    is_dead = (df["MORTSTAT"] == 1).to_numpy()
    dodqtr = df["DODQTR"]
    dodyear = df["DODYEAR"].to_numpy(dtype=float)
    qtr_frac = dodqtr.map(QTR_FRAC).fillna(0.5).to_numpy()
    death_time = dodyear + qtr_frac
    end_time = np.where(is_dead, death_time, FOLLOWUP_END)
    followup_years = np.clip(end_time - interview_time, 1 / 365, None)

    if max_followup_years is not None:
        # death only counts as an event if it happened within the cap;
        # otherwise this person is censored (alive, for modeling purposes)
        # at the cap.
        is_dead = is_dead & (followup_years <= max_followup_years)
        followup_years = np.minimum(followup_years, max_followup_years)

    n_intervals = np.ceil(followup_years).astype(int)
    n_intervals = np.clip(n_intervals, 1, None)

    person_idx, pos = ragged_arange(n_intervals)
    total_rows = len(person_idx)
    print(f"Lexis expansion: {n} people -> {total_rows} person-year rows")

    age_p = df["age_p"].to_numpy()[person_idx]
    srvy_yr = df["srvy_yr"].to_numpy()[person_idx]
    followup = followup_years[person_idx]
    n_int_row = n_intervals[person_idx]
    is_dead_row = is_dead[person_idx]

    attained_age = age_p + pos
    calendar_year = srvy_yr + pos
    time_in_interval = np.clip(np.minimum(pos + 1, followup) - pos, 0, 1)
    is_last = (pos == n_int_row - 1)
    death_flag = (is_last & is_dead_row).astype(int)

    sex = df["sex"].to_numpy()[person_idx]
    factor_cols = {fid: df[fid].to_numpy()[person_idx] for fid in ALL_FACTOR_IDS}
    ucod = df["UCOD_LEADING"].to_numpy()[person_idx]
    ucod_at_death = np.where(death_flag == 1, ucod, None)
    cause = pd.Series(ucod_at_death).map(UCOD_TO_CAUSE)

    age5 = np.minimum((attained_age // 5) * 5, 95).astype(int)
    ageband = age_band_index(attained_age)

    cell = pd.DataFrame({
        "sex": sex, "attained_age": attained_age, "age5": age5,
        "calendar_year": calendar_year, "ageband": ageband,
        **factor_cols,
        "person_years": time_in_interval, "deaths": death_flag,
        "cause": cause.to_numpy(),
    })
    for c in CAUSES:
        cid = c["id"]
        cell[f"deaths_{cid}"] = np.where(cell["cause"] == cid, cell["deaths"], 0)

    group_cols = ["sex", "attained_age", "age5", "calendar_year", "ageband"] + ALL_FACTOR_IDS
    agg = {"person_years": "sum", "deaths": "sum"}
    for c in CAUSES:
        agg[f"deaths_{c['id']}"] = "sum"
    cells = cell.groupby(group_cols, as_index=False, observed=True).agg(agg)
    print(f"Collapsed to {len(cells)} cells")
    return cells


def build_design(cells: pd.DataFrame):
    """Fully-interacted dummy design: age5 baseline dummies (reference bin
    absorbed into intercept) + linear calendar-year term +, for every factor
    level other than its reference, one 0/1 column per age band (band 0
    dummy included too -- there is no separate 'main effect' column, so each
    column's coefficient IS that level's logHR in that band directly)."""
    X = pd.DataFrame(index=cells.index)
    X["intercept"] = 1.0

    age5_vals = sorted(cells["age5"].unique())
    ref_age5 = age5_vals[0]
    for a in age5_vals:
        if a == ref_age5:
            continue
        X[f"age5_{a}"] = (cells["age5"] == a).astype(float)

    X["cal_year_c"] = cells["calendar_year"].astype(float) - 2008.0

    feature_map = []  # (colname, factor, level, band)
    for factor, levels in FACTOR_LEVELS.items():
        ref = FACTOR_REFERENCE[factor]
        present_levels = set(cells[factor].unique())
        for level in levels:
            if level == ref or level not in present_levels:
                continue
            for band in (0, 1, 2):
                colname = f"{factor}__{level}__b{band}"
                X[colname] = ((cells[factor] == level) & (cells["ageband"] == band)).astype(float)
                feature_map.append((colname, factor, level, band))
    return X, feature_map


def fit_sex(cells_sex: pd.DataFrame):
    X, feature_map = build_design(cells_sex)
    y = cells_sex["deaths"].to_numpy()
    offset = np.log(cells_sex["person_years"].to_numpy())
    model = sm.GLM(y, X.to_numpy(), family=sm.families.Poisson(), offset=offset)
    res = model.fit()
    coefs = pd.Series(res.params, index=X.columns)
    ses = pd.Series(res.bse, index=X.columns)
    return res, coefs, ses, feature_map


def extract_factor_hr(coefs, ses, feature_map, factor_id):
    """Return {level: {'logHR': [b0,b1,b2], 'se': [b0,b1,b2]}} for one factor."""
    out = {}
    for colname, factor, level, band in feature_map:
        if factor != factor_id:
            continue
        out.setdefault(level, {"logHR": [None, None, None], "se": [None, None, None]})
        out[level]["logHR"][band] = float(coefs[colname])
        out[level]["se"][band] = float(ses[colname])
    return out


def weighted_band_hr(cells_sex, factor_id, level, hr_by_level, age_lo, age_hi):
    """Person-year-weighted average HR across bands whose range overlaps
    [age_lo, age_hi), for sanity-check reporting."""
    bands = []
    if age_lo < 65:
        bands.append(0)
    if age_lo < 80 and age_hi > 65:
        bands.append(1)
    if age_hi > 80:
        bands.append(2)
    bands = sorted(set(bands))
    sub = cells_sex[(cells_sex["attained_age"] >= age_lo) & (cells_sex["attained_age"] < age_hi)
                     & (cells_sex["ageband"].isin(bands))]
    weights = sub.groupby("ageband", observed=True)["person_years"].sum()
    num, den = 0.0, 0.0
    for b in bands:
        w = weights.get(b, 0.0)
        if w <= 0:
            continue
        num += w * hr_by_level[level]["logHR"][b]
        den += w
    if den == 0:
        return None
    return float(np.exp(num / den))


def compute_anchor_ages(cells: pd.DataFrame) -> list:
    """Person-year-weighted mean attained age within each of the 3 age
    bands, across the whole fitting cohort (both sexes pooled -- same
    anchors for every factor, since every factor shares ageBands=[25,65,80]
    here). Used to linearly interpolate logHR by age instead of stepping at
    band edges. Per Brook, 2026-09-24."""
    anchors = []
    for band in (0, 1, 2):
        sub = cells[cells["ageband"] == band]
        w = sub["person_years"]
        mean_age = float((sub["attained_age"] * w).sum() / w.sum())
        anchors.append(round(mean_age, 1))
    return anchors


def main():
    cells_path = os.path.join(WORK, "nhis_cells.parquet")
    cells = build_cells()
    cells.to_parquet(cells_path, index=False)
    print(f"Wrote {cells_path}")

    anchor_ages = compute_anchor_ages(cells)
    print(f"anchorAges (person-year-weighted mean age per band): {anchor_ages}")

    results = {}
    fit_stats = {}
    sanity = {}
    for sex in ("female", "male"):
        cells_sex = cells[cells["sex"] == sex].copy()
        print(f"\n== fitting {sex}: {len(cells_sex)} cells, "
              f"{cells_sex['deaths'].sum():.0f} deaths, "
              f"{cells_sex['person_years'].sum():.0f} person-years ==")
        res, coefs, ses, feature_map = fit_sex(cells_sex)
        results[sex] = {"coefs": coefs, "ses": ses, "feature_map": feature_map}
        fit_stats[sex] = {
            "n_cells": int(len(cells_sex)),
            "deaths": int(cells_sex["deaths"].sum()),
            "person_years": float(cells_sex["person_years"].sum()),
            "n_people": None,  # filled below from nhis_person.parquet
            "loglik": float(res.llf),
            "deviance": float(res.deviance),
            "df_resid": float(res.df_resid),
        }

        hr_by_factor = {
            fid: extract_factor_hr(coefs, ses, feature_map, fid) if fid in [f[1] for f in feature_map] else {}
            for fid in ALL_FACTOR_IDS
        }
        smoke_hr = hr_by_factor["smoking"]
        educ_hr = hr_by_factor["education"]
        inc_hr = hr_by_factor["income"]

        sanity[sex] = {
            "current_vs_never_smoking_HR_25_79": weighted_band_hr(cells_sex, "smoking", "current", smoke_hr, 25, 79),
            "current_vs_never_smoking_HR_by_band": {f"band{b}_{AGE_BANDS[b]}+": smoke_hr["current"]["logHR"][b] and float(np.exp(smoke_hr["current"]["logHR"][b])) for b in (0, 1, 2)},
            "ba_plus_vs_hs_HR_by_band": {f"band{b}_{AGE_BANDS[b]}+": educ_hr["ba_plus"]["logHR"][b] and float(np.exp(educ_hr["ba_plus"]["logHR"][b])) for b in (0, 1, 2)} if "ba_plus" in educ_hr else None,
            "income_ge5_vs_lt2_HR_by_band": {f"band{b}_{AGE_BANDS[b]}+": inc_hr["ge5"]["logHR"][b] and float(np.exp(inc_hr["ge5"]["logHR"][b])) for b in (0, 1, 2)} if "ge5" in inc_hr else None,
            "aerobic_strength_vs_inactive_HR_by_band": {f"band{b}_{AGE_BANDS[b]}+": hr_by_factor["exercise"]["aerobic_strength"]["logHR"][b] and float(np.exp(hr_by_factor["exercise"]["aerobic_strength"]["logHR"][b])) for b in (0, 1, 2)} if "aerobic_strength" in hr_by_factor["exercise"] else None,
            "heavy_vs_never_alcohol_HR_by_band": {f"band{b}_{AGE_BANDS[b]}+": hr_by_factor["alcohol"]["heavy"]["logHR"][b] and float(np.exp(hr_by_factor["alcohol"]["heavy"]["logHR"][b])) for b in (0, 1, 2)} if "heavy" in hr_by_factor["alcohol"] else None,
            "moderate_vs_never_alcohol_HR_by_band": {f"band{b}_{AGE_BANDS[b]}+": hr_by_factor["alcohol"]["moderate"]["logHR"][b] and float(np.exp(hr_by_factor["alcohol"]["moderate"]["logHR"][b])) for b in (0, 1, 2)} if "moderate" in hr_by_factor["alcohol"] else None,
        }
        print(json.dumps(sanity[sex], indent=2))

        results[sex].update({f"{fid}_hr": hr_by_factor[fid] for fid in ALL_FACTOR_IDS})

    person = pd.read_parquet(os.path.join(WORK, "nhis_person.parquet"))
    for sex in ("female", "male"):
        sub = person[person["sex"] == sex]
        fit_stats[sex]["n_people"] = int(len(sub))
        fit_stats[sex]["deaths_people"] = int((sub["MORTSTAT"] == 1).sum())

    # ---- assemble Factor[] objects for the model contract ----
    factor_defs = [
        {
            "id": "smoking", "label": "Smoking",
            "question": "Do you smoke, or have you smoked in the past?",
            "reference": "never",
            "levels": [
                {"id": "never", "label": "Never smoked"},
                {"id": "current", "label": "Current smoker"},
                {"id": "former_lt10", "label": "Former smoker, quit <10 years ago"},
                {"id": "former_10to19", "label": "Former smoker, quit 10-19 years ago"},
                {"id": "former_20plus", "label": "Former smoker, quit 20+ years ago"},
                {"id": "former_unknown", "label": "Former smoker, quit date unknown"},
            ],
        },
        {
            "id": "education", "label": "Education",
            "question": "What is the highest level of school you have completed?",
            "reference": "hs_ged",
            "levels": [
                {"id": "less_than_hs", "label": "Less than high school"},
                {"id": "hs_ged", "label": "High school diploma or GED"},
                {"id": "some_college", "label": "Some college or associate degree"},
                {"id": "ba_plus", "label": "Bachelor's degree or higher"},
            ],
        },
        {
            "id": "income", "label": "Household income",
            "question": "What is your approximate household income?",
            "reference": "lt2",
            "levels": [
                {"id": "lt2", "label": "Lower income", "help": "Family income under about 2x the federal poverty line"},
                {"id": "p2to5", "label": "Middle income", "help": "Family income 2x to 5x the federal poverty line"},
                {"id": "ge5", "label": "$150k+ household income", "help": "Family income at or above 5x the federal poverty line -- about $156k/yr for a family of 4 in 2024 dollars, our proxy for roughly $150k+ household income"},
                {"id": "missing", "label": "Prefer not to say / unknown"},
            ],
        },
        {
            "id": "bmi", "label": "Body mass index",
            "question": "What is your approximate BMI?",
            "reference": "normal",
            "levels": [
                {"id": "underweight", "label": "Underweight (BMI under 18.5)"},
                {"id": "normal", "label": "Normal weight (BMI 18.5-24.9)"},
                {"id": "overweight", "label": "Overweight (BMI 25-29.9)"},
                {"id": "obese1", "label": "Obese (BMI 30-34.9)"},
                {"id": "obese2", "label": "Obese (BMI 35+)"},
                {"id": "missing", "label": "Unknown"},
            ],
        },
        {
            "id": "exercise", "label": "Exercise",
            "question": "How much moderate or vigorous exercise do you get in a typical week?",
            "reference": "inactive",
            "levels": [
                {"id": "inactive", "label": "No leisure-time exercise"},
                {"id": "some", "label": "Some exercise, under 150 min/week (moderate-equivalent)"},
                {"id": "aerobic", "label": "150+ min/week, no regular strength training"},
                {"id": "aerobic_strength", "label": "150+ min/week plus strength training 2+ times/week"},
                {"id": "missing", "label": "Unknown"},
            ],
        },
        {
            "id": "alcohol", "label": "Alcohol",
            "question": "How would you describe your alcohol use?",
            "reference": "never",
            "levels": [
                {"id": "never", "label": "Never drank (lifetime abstainer)"},
                {"id": "former", "label": "Former drinker"},
                {"id": "light", "label": "Light drinker (up to 3 drinks/week)"},
                {"id": "moderate", "label": "Moderate drinker"},
                {"id": "heavy", "label": "Heavy drinker"},
                {"id": "missing", "label": "Unknown"},
            ],
        },
    ]

    hr_key = {fid: f"{fid}_hr" for fid in ALL_FACTOR_IDS}
    for fd in factor_defs:
        fid = fd["id"]
        fd["ageBands"] = AGE_BANDS
        fd["anchorAges"] = anchor_ages
        fd["logHR"] = {"female": {}, "male": {}}
        fd["se"] = {"female": {}, "male": {}}
        for sex in ("female", "male"):
            hr = results[sex][hr_key[fid]]
            for lvl in fd["levels"]:
                lid = lvl["id"]
                if lid == fd["reference"]:
                    fd["logHR"][sex][lid] = [0.0, 0.0, 0.0]
                    fd["se"][sex][lid] = [0.0, 0.0, 0.0]
                elif lid in hr:
                    fd["logHR"][sex][lid] = hr[lid]["logHR"]
                    fd["se"][sex][lid] = hr[lid]["se"]
                else:
                    fd["logHR"][sex][lid] = None
                    fd["se"][sex][lid] = None
        fd["source"] = "NHIS 1997-2004 linked to NCHS Linked Mortality File (public-use, follow-up through 2019-12-31); mutually adjusted Poisson hazard model, unweighted."
        notes = {
            "smoking": "'former_unknown' level is defined but has 0 people in the 1997-2004 fitting cohort (every former smoker had a valid years-since-quit value); its logHR is null.",
            "income": "'missing' (undefinable/unknown ratio-to-poverty, ~19.7% of the cohort) kept as its own level rather than dropped; treat as a mixed population, not a clean stratum.",
            "bmi": "Fit in the same mutually-adjusted model as the other three factors (extraction was clean across all 8 years); 'missing' kept as its own level so BMI's inclusion doesn't shrink the sample for the other factors.",
            "exercise": "Weekly moderate-equivalent minutes = moderate freq/wk * minutes + 2 * vigorous freq/wk * minutes; 'aerobic'/'aerobic_strength' split at 150 min/week and 2+/week strength-training sessions, matching HHS physical activity guidelines. 'missing' (~10% of the cohort) covers refused/not-ascertained frequency or session length, or 'unable to do this activity' answers that left a needed component unresolvable; kept as its own level rather than dropped.",
            "alcohol": "ALCSTAT1(1997-2003)/ALCSTAT(2004) gives never/former/current/unknown; current drinkers are split into light/moderate/heavy by weekly drinks (drinking days/week from ALC12MWK, falling back to ALC12MMO or ALC12MYR when the weekly field isn't populated, times ALCAMT average drinks/drinking-day), computed from raw quantity-frequency rather than NHIS's own finer alcohol recode (ALC7STAT), which only exists for survey years 2001-2003. Thresholds: light <=3/wk both sexes; moderate up to 14/wk men or 7/wk women; heavy above that. 'missing' (~10% of the cohort) covers unresolvable current-drinker volume or unknown drinking status; kept as its own level.",
        }.get(fid)
        if notes:
            fd["notes"] = notes

    out = {
        "factors": factor_defs,
        "fit": fit_stats,
        "sanity_checks": sanity,
    }
    out_path = os.path.join(OUT, "nhis_model_factors.json")
    with open(out_path, "w") as f:
        json.dump(out, f, indent=2)
    print(f"\nWrote {out_path}")


if __name__ == "__main__":
    main()
