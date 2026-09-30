# /// script
# requires-python = ">=3.11"
# dependencies = ["pandas>=2.0", "numpy", "statsmodels", "pyarrow"]
# ///
"""
Sensitivity check: baseline smoking/education/income/BMI is measured once at
interview but the fitting cohort has 15-22 years of follow-up, so a
mutually-adjusted HR could be diluted by people who change status (quit
smoking, gain weight, etc.) long after their interview. Refit the same
all-cause Poisson spec with follow-up administratively censored at 10 years
after interview and compare the main-level logHRs against the primary
(full-follow-up) model. Per Brook: keep the full-follow-up model as primary
unless a current-smoking logHR moves by more than ~15%; if it does, flag it
rather than switch.

Usage:
    uv run nhis_06_sensitivity.py

Reads work/nhis_person.parquet (via nhis_03_fit.build_cells) and
out/nhis_model_factors.json (the primary model). Writes
out/nhis_sensitivity.json and prints a comparison table for MODEL.md.
"""
import os
import sys
import json

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nhis_common import OUT, FACTOR_LEVELS, FACTOR_REFERENCE, AGE_BANDS
from nhis_03_fit import build_cells, fit_sex, extract_factor_hr

CAP_YEARS = 10.0
MAIN_LEVELS = {
    "smoking": "current",
    "education": "ba_plus",
    "income": "ge5",
    "bmi": "obese2",
}
SWITCH_THRESHOLD = 0.15


def main():
    with open(os.path.join(OUT, "nhis_model_factors.json")) as f:
        primary = json.load(f)
    primary_factors = {f["id"]: f for f in primary["factors"]}

    cells = build_cells(max_followup_years=CAP_YEARS)
    print(f"Sensitivity cells (10y cap): {len(cells)} rows, "
          f"deaths={cells['deaths'].sum():.0f}, person_years={cells['person_years'].sum():.0f}")

    sens_factors = {}
    comparison_rows = []
    breach = False
    for sex in ("female", "male"):
        cells_sex = cells[cells["sex"] == sex].copy()
        print(f"\n== fitting {sex} (10y cap): {len(cells_sex)} cells, "
              f"{cells_sex['deaths'].sum():.0f} deaths ==")
        res, coefs, ses, feature_map = fit_sex(cells_sex)
        for factor_id, ref_level in MAIN_LEVELS.items():
            hr = extract_factor_hr(coefs, ses, feature_map, factor_id)
            if ref_level not in hr:
                continue
            sens_logHR = hr[ref_level]["logHR"]
            prim_logHR = primary_factors[factor_id]["logHR"][sex].get(ref_level)
            for band in (0, 1, 2):
                sv = sens_logHR[band]
                pv = prim_logHR[band] if prim_logHR else None
                pct_change = None
                if pv is not None and sv is not None and abs(pv) > 1e-9:
                    pct_change = (sv - pv) / abs(pv)
                row = {
                    "factor": factor_id, "level": ref_level, "sex": sex, "band": band,
                    "age_band_label": f"{AGE_BANDS[band]}+",
                    "primary_logHR": pv, "sensitivity_10y_logHR": sv,
                    "primary_HR": float(np.exp(pv)) if pv is not None else None,
                    "sensitivity_10y_HR": float(np.exp(sv)) if sv is not None else None,
                    "pct_change_logHR": pct_change,
                }
                comparison_rows.append(row)
                if factor_id == "smoking" and ref_level == "current" and pct_change is not None:
                    if abs(pct_change) > SWITCH_THRESHOLD:
                        breach = True
                        print(f"  ** BREACH ** {sex} band{band} current-smoking logHR moved "
                              f"{pct_change:+.1%} (primary {pv:.3f} -> 10y-cap {sv:.3f})")

        sens_factors[sex] = {factor: extract_factor_hr(coefs, ses, feature_map, factor) for factor in FACTOR_LEVELS}

    print("\n=== comparison table (main level per factor) ===")
    print(f"{'factor':10s} {'level':14s} {'sex':7s} {'band':6s} {'primary HR':>11s} {'10y-cap HR':>11s} {'% chg logHR':>12s}")
    for r in comparison_rows:
        p = f"{r['primary_HR']:.2f}" if r["primary_HR"] is not None else "NA"
        s = f"{r['sensitivity_10y_HR']:.2f}" if r["sensitivity_10y_HR"] is not None else "NA"
        c = f"{r['pct_change_logHR']:+.1%}" if r["pct_change_logHR"] is not None else "NA"
        print(f"{r['factor']:10s} {r['level']:14s} {r['sex']:7s} {r['age_band_label']:6s} {p:>11s} {s:>11s} {c:>12s}")

    print(f"\ncurrent-smoking logHR breach (>15%): {breach}")
    print("DECISION: keeping full-follow-up model as primary." if not breach else
          "DECISION NEEDED: threshold breached -- flagging to Brook before any switch.")

    out = {
        "cap_years": CAP_YEARS,
        "switch_threshold": SWITCH_THRESHOLD,
        "current_smoking_breach": breach,
        "comparison": comparison_rows,
        "n_cells": int(len(cells)),
        "deaths": int(cells["deaths"].sum()),
        "person_years": float(cells["person_years"].sum()),
    }
    out_path = os.path.join(OUT, "nhis_sensitivity.json")
    with open(out_path, "w") as f:
        json.dump(out, f, indent=2)
    print(f"\nWrote {out_path}")


if __name__ == "__main__":
    main()
