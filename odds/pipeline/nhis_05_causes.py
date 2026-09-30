# /// script
# requires-python = ">=3.11"
# dependencies = ["pandas>=2.0", "numpy", "statsmodels", "pyarrow"]
# ///
"""
Cause-specific hazard models. For each of 8 UCOD_LEADING-derived causes and
each sex, fit the same mutually-adjusted Poisson spec as the all-cause model
(nhis_03_fit.py) on the same Lexis person-year cells, but with that cause's
deaths as the outcome (competing causes and survivors are both non-events --
standard cause-specific-hazard parameterization, same person-time
denominator as the all-cause model). If a cause has fewer than 1000 deaths
for a sex, the factor x age-band interaction is dropped and a single logHR
(repeated 3x) is reported instead, to avoid overfitting sparse cells.

UCOD_LEADING grouping (public-use LMF codebook):
  001 heart, 002 cancer, 003 respiratory (CLRD), 004 unintentional_injury,
  005 stroke, 006 alzheimers, 007 diabetes, 008/009/010 -> other (flu/
  pneumonia, nephritis, residual -- this is also where suicide and homicide
  fall, since UCOD_LEADING doesn't break those out; the app-assembly step
  uses these "other" HRs for its separate suicide_homicide cause bucket).

Per-cause calibration uses the same anchor-age linear interpolation as the
all-cause model (Brook, 2026-09-24, PLAN.md Factor.anchorAges): each
respondent's cause-specific logHR is interpolated between the *top-level*
factor's 3 anchor ages (read from out/nhis_model_factors.json, written by
nhis_03_fit.py) rather than stepped at band edges.

Usage:
    uv run nhis_05_causes.py

Reads work/nhis_cells.parquet (written by nhis_03_fit.py), work/nhis_person.parquet,
and the 2023 NHIS adult CSV. Writes out/nhis_causes.json.
"""
import os
import sys
import json
import zipfile

import numpy as np
import pandas as pd
import statsmodels.api as sm

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nhis_common import (
    WORK, OUT, RAW, FACTOR_LEVELS, FACTOR_REFERENCE, CAUSES, age_band_index,
    income_level, interp_logHR, ALL_FACTOR_IDS,
)
from nhis_04_calibrate import educ_level_2023, load_calib_adult, subgroup_weights

DEATH_THRESHOLD = 1000
MAXAGE = 110


def build_design(cells: pd.DataFrame, use_bands: bool):
    X = pd.DataFrame(index=cells.index)
    X["intercept"] = 1.0
    age5_vals = sorted(cells["age5"].unique())
    ref_age5 = age5_vals[0]
    for a in age5_vals:
        if a == ref_age5:
            continue
        X[f"age5_{a}"] = (cells["age5"] == a).astype(float)
    X["cal_year_c"] = cells["calendar_year"].astype(float) - 2008.0

    feature_map = []
    for factor, levels in FACTOR_LEVELS.items():
        ref = FACTOR_REFERENCE[factor]
        present = set(cells[factor].unique())
        for level in levels:
            if level == ref or level not in present:
                continue
            if use_bands:
                for band in (0, 1, 2):
                    colname = f"{factor}__{level}__b{band}"
                    X[colname] = ((cells[factor] == level) & (cells["ageband"] == band)).astype(float)
                    feature_map.append((colname, factor, level, band))
            else:
                colname = f"{factor}__{level}__all"
                X[colname] = (cells[factor] == level).astype(float)
                for band in (0, 1, 2):
                    feature_map.append((colname, factor, level, band))
    return X, feature_map


def fit_cause_sex(cells_sex: pd.DataFrame, cause_id: str, use_bands: bool):
    X, feature_map = build_design(cells_sex, use_bands)
    y = cells_sex[f"deaths_{cause_id}"].to_numpy()
    offset = np.log(cells_sex["person_years"].to_numpy())
    model = sm.GLM(y, X.to_numpy(), family=sm.families.Poisson(), offset=offset)
    res = model.fit()
    coefs = pd.Series(res.params, index=X.columns)
    ses = pd.Series(res.bse, index=X.columns)

    out = {}
    seen = set()
    for colname, factor, level, band in feature_map:
        out.setdefault(factor, {}).setdefault(level, {"logHR": [None, None, None], "se": [None, None, None]})
        out[factor][level]["logHR"][band] = float(coefs[colname])
        out[factor][level]["se"][band] = float(ses[colname])
    return out


def compute_calibration_for_cause(cause_logHR, person, df2023, former_w, obese_w, has_bmi, anchor_ages):
    """Same convention as the all-cause calibration
    (nhis_04_calibrate.compute_query_age_curves): logHR is linearly
    interpolated via anchor_ages, and every respondent pooled into a given
    query age's +/-2yr window is evaluated AT THAT QUERY AGE (not their own
    individual age) -- required for consistency with the app's own runtime
    per-factor evaluation, and what removes the old band-edge mismatch. The
    former/obese sub-level mixture weight uses the query age's (sex,
    age-band) bucket."""
    active_factors = ALL_FACTOR_IDS if has_bmi else [f for f in ALL_FACTOR_IDS if f != "bmi"]
    factor_col = {
        "smoking": "smoking_coarse", "education": "education", "income": "income", "bmi": "bmi_coarse",
        "exercise": "exercise", "alcohol": "alcohol",
    }

    def rr_for_group(sex, age, weight_band, factor_id, level):
        fac = cause_logHR.get(factor_id, {})
        aa = anchor_ages[factor_id]
        if factor_id == "smoking" and level == "former":
            total = 0.0
            for sub in ("former_lt10", "former_10to19", "former_20plus"):
                w = former_w.get((sex, weight_band, sub), 0.0)
                entry = fac.get(sub)
                if w == 0 or entry is None:
                    continue
                lh = interp_logHR(age, aa, entry["logHR"])
                if lh is None:
                    continue
                total += w * np.exp(lh)
            return total if total > 0 else 1.0
        if factor_id == "bmi" and level == "obese":
            total = 0.0
            for sub in ("obese1", "obese2"):
                w = obese_w.get((sex, weight_band, sub), 0.0)
                entry = fac.get(sub)
                if w == 0 or entry is None:
                    continue
                lh = interp_logHR(age, aa, entry["logHR"])
                if lh is None:
                    continue
                total += w * np.exp(lh)
            return total if total > 0 else 1.0
        entry = fac.get(level)
        if entry is None:
            return 1.0
        lh = interp_logHR(age, aa, entry["logHR"])
        return float(np.exp(lh)) if lh is not None else 1.0

    calibration = {}
    for sex in ("female", "male"):
        sub = df2023[df2023["sex"] == sex]
        distinct_levels = {fid: sub[factor_col[fid]].dropna().unique().tolist() for fid in active_factors}
        curve = np.ones(MAXAGE + 1)

        def eval_window(window, query_age):
            w = window["WTFA_A"].to_numpy(dtype=float)
            wsum = w.sum()
            if wsum <= 0:
                return None
            band = int(age_band_index(np.array([query_age]))[0])
            rr_cols = []
            for fid in active_factors:
                table = {lvl: rr_for_group(sex, query_age, band, fid, lvl) for lvl in distinct_levels[fid]}
                rr_cols.append(window[factor_col[fid]].map(table).to_numpy(dtype=float))
            prod_all = np.prod(rr_cols, axis=0)
            return float((prod_all * w).sum() / wsum)

        for age in range(25, 85):
            window = sub[(sub["AGEP_A"] >= age - 2) & (sub["AGEP_A"] <= age + 2)]
            val = eval_window(window, age)
            if val is not None:
                curve[age] = val
        top = sub[sub["AGEP_A"] >= 85]
        top_val = eval_window(top, 85)
        if top_val is None:
            top_val = curve[84]
        for age in range(85, MAXAGE + 1):
            curve[age] = top_val
        for age in range(0, 25):
            curve[age] = curve[25]
        calibration[sex] = curve.tolist()
    return calibration


def main():
    cells = pd.read_parquet(os.path.join(WORK, "nhis_cells.parquet"))
    person = pd.read_parquet(os.path.join(WORK, "nhis_person.parquet"))
    former_w, obese_w = subgroup_weights(person)

    with open(os.path.join(OUT, "nhis_model_factors.json")) as f:
        _factors_model = json.load(f)
    anchor_ages = {f["id"]: f["anchorAges"] for f in _factors_model["factors"]}

    df2023 = load_calib_adult()  # variable name kept from when the source was 2023; it's 2024 data now (see nhis_04_calibrate.py)
    smk = df2023["SMKCIGST_A"]
    df2023["smoking_coarse"] = np.select(
        [smk.isin([1, 2]), smk == 3, smk == 4], ["current", "former", "never"], default=None)
    df2023 = df2023[df2023["smoking_coarse"].notna()].copy()
    bcat = df2023["BMICAT_A"]
    df2023["bmi_coarse"] = np.select(
        [bcat == 1, bcat == 2, bcat == 3, bcat == 4],
        ["underweight", "normal", "overweight", "obese"], default="missing")

    has_bmi = True

    all_logHR = {}
    all_se = {}
    all_deaths = {}
    all_calibration = {}

    for cause in CAUSES:
        cid = cause["id"]
        print(f"\n=== cause: {cid} ===")
        cause_logHR = {}
        cause_se = {}
        cause_deaths = {}
        for sex in ("female", "male"):
            cells_sex = cells[cells["sex"] == sex]
            n_deaths = int(cells_sex[f"deaths_{cid}"].sum())
            use_bands = n_deaths >= DEATH_THRESHOLD
            print(f"  {sex}: {n_deaths} deaths, use_bands={use_bands}")
            fit_out = fit_cause_sex(cells_sex, cid, use_bands)
            cause_deaths[sex] = n_deaths
            for factor, levels in fit_out.items():
                cause_logHR.setdefault(factor, {})[sex] = {lvl: v["logHR"] for lvl, v in levels.items()}
                cause_se.setdefault(factor, {})[sex] = {lvl: v["se"] for lvl, v in levels.items()}
            # fill reference level with zeros for downstream consumers
            for factor, levels in FACTOR_LEVELS.items():
                ref = FACTOR_REFERENCE[factor]
                cause_logHR.setdefault(factor, {}).setdefault(sex, {})[ref] = [0.0, 0.0, 0.0]
                cause_se.setdefault(factor, {}).setdefault(sex, {})[ref] = [0.0, 0.0, 0.0]

        all_logHR[cid] = cause_logHR
        all_se[cid] = cause_se
        all_deaths[cid] = cause_deaths

        # build the {factor: {level: {logHR:[..]}}} shape compute_calibration_for_cause expects,
        # per sex, from cause_logHR[factor][sex][level]
        def logHR_for_sex(sex):
            out = {}
            for factor, bysex in cause_logHR.items():
                out[factor] = {lvl: {"logHR": val} for lvl, val in bysex.get(sex, {}).items()}
            return out

        calib = {}
        for sex in ("female", "male"):
            lh = logHR_for_sex(sex)
            df_sex = df2023[df2023["sex"] == sex]
            sub_calib = compute_calibration_for_cause(lh, person, df_sex, former_w, obese_w, has_bmi, anchor_ages)
            calib[sex] = sub_calib[sex]
        all_calibration[cid] = calib
        print(f"  calibration female age45={calib['female'][45]:.3f} male age45={calib['male'][45]:.3f}")

    # sanity check: current vs never smoking HR by cause (band 0, ages 25-64)
    print("\n=== sanity: current-vs-never smoking HR, band0 (25-64) ===")
    sanity = {}
    for cause in CAUSES:
        cid = cause["id"]
        row = {}
        for sex in ("female", "male"):
            entry = all_logHR[cid].get("smoking", {}).get(sex, {}).get("current")
            row[sex] = float(np.exp(entry[0])) if entry and entry[0] is not None else None
        sanity[cid] = row
        print(f"  {cid}: female={row['female']:.2f} male={row['male']:.2f}" if row['female'] and row['male'] else f"  {cid}: {row}")

    out = {
        "causes": CAUSES,
        "logHR": all_logHR,
        "se": all_se,
        "calibration": all_calibration,
        "deaths": all_deaths,
        "sanity_current_vs_never_smoking_HR_band0": sanity,
    }
    out_path = os.path.join(OUT, "nhis_causes.json")
    with open(out_path, "w") as f:
        json.dump(out, f, indent=2)
    print(f"\nWrote {out_path}")


if __name__ == "__main__":
    main()
