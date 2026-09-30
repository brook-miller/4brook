# /// script
# requires-python = ">=3.11"
# dependencies = ["pandas>=2.0", "pyarrow"]
# ///
"""
Build the person-level analytic file: parse each year's NHIS fixed-width
extract(s) using column positions read straight out of that year's SAS
read-in program, link to the NHIS-LMF mortality file on PUBLICID, recode
factor levels, and restrict to ELIGSTAT==1 / interview age 25-84.

1997-2003: samadult.zip is self-contained (has HHX/FMX/PX, AGE_P, SEX, EDUC,
RAT_CAT, SMKSTAT2, SMKQTY, BMI, WTFA_SA all in one file).

2004: NCHS split the file -- samadult has FPX + smoking/BMI/weight only;
AGE_P/SEX/EDUC1 moved to personsx; RAT_CAT moved to familyxx. All three are
merged on HHX/FMX(/FPX).

Usage:
    uv run nhis_02_build.py

Writes odds/pipeline/work/nhis_person.parquet and
odds/pipeline/work/build_summary.csv (N per year, join/eligibility drops).
"""
import os
import sys
import zipfile

import numpy as np
import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nhis_common import (
    RAW, LAYOUTS, WORK, FIT_YEARS,
    parse_sas_colspecs, read_fwf_vars, read_lmf,
    educ_level, income_level, smoking_level, bmi_level,
    exercise_level, alcohol_level,
)

os.makedirs(WORK, exist_ok=True)


def open_source(path: str):
    """Return a binary file-like object for a .zip (first .DAT member) or a
    plain .dat/.DAT file."""
    if path.lower().endswith(".zip"):
        zf = zipfile.ZipFile(path)
        members = [n for n in zf.namelist() if n.lower().endswith(".dat")]
        if not members:
            members = zf.namelist()
        return zf.open(members[0])
    return open(path, "rb")


ID_STRINGS = {"HHX", "FMX", "PX", "FPX"}

EXERCISE_ALCOHOL_VARS = [
    "MODFREQW", "MODMIN", "VIGFREQW", "VIGMIN", "STRFREQW",
    "ALCAMT", "ALC12MWK", "ALC12MYR",
]
OUTPUT_COLS = [
    "PUBLICID", "YEAR", "AGE_P", "SEX", "EDUC_RAW", "RAT_CAT", "SMKSTAT2", "SMKQTY", "BMI", "WTFA_SA",
    "MODFREQW", "MODMIN", "VIGFREQW", "VIGMIN", "STRFREQW",
    "ALCSTAT_RAW", "ALCAMT", "ALC12MWK", "ALC12MMO", "ALC12MYR",
]

SAMADULT_VARS_SELF = [
    "SRVY_YR", "HHX", "FMX", "PX", "AGE_P", "SEX",
    "EDUC", "RAT_CAT", "SMKSTAT2", "SMKQTY", "BMI", "WTFA_SA",
    "ALCSTAT1", "ALC12MMO",
] + EXERCISE_ALCOHOL_VARS
SAMADULT_VARS_2004 = [
    "SRVY_YR", "HHX", "FMX", "FPX", "SMKSTAT2", "SMKQTY", "BMI", "WTFA_SA",
    "ALCSTAT",  # 2004 has no ALC12MMO (dropped from the public extract that year)
] + EXERCISE_ALCOHOL_VARS
PERSONSX_VARS_2004 = ["SRVY_YR", "HHX", "FMX", "FPX", "AGE_P", "SEX", "EDUC1"]
FAMILYXX_VARS_2004 = ["SRVY_YR", "HHX", "FMX", "RAT_CAT"]


def build_publicid(df, yearcol, hhx, fmx, px):
    return (
        df[yearcol].astype(int).astype(str).str.zfill(4)
        + df[hhx].str.strip()
        + df[fmx].str.strip()
        + df[px].str.strip()
    )


def build_year_self_contained(year: int) -> pd.DataFrame:
    sa_path = os.path.join(RAW, str(year), "samadult.zip")
    if not os.path.exists(sa_path):
        sa_path = os.path.join(RAW, str(year), "SAMADULT.DAT")
    layout_path = os.path.join(LAYOUTS, str(year), "samadult.sas")
    colspec = parse_sas_colspecs(layout_path, SAMADULT_VARS_SELF)
    missing = [v for v in SAMADULT_VARS_SELF if v not in colspec]
    if missing:
        raise RuntimeError(f"{year}: could not locate columns for {missing} in {layout_path}")
    with open_source(sa_path) as fh:
        df = read_fwf_vars(fh, colspec, string_vars=ID_STRINGS)
    df["PUBLICID"] = build_publicid(df, "SRVY_YR", "HHX", "FMX", "PX")
    df = df.rename(columns={"EDUC": "EDUC_RAW", "ALCSTAT1": "ALCSTAT_RAW"})
    df["YEAR"] = year
    return df[OUTPUT_COLS]


def build_year_2004() -> pd.DataFrame:
    year = 2004
    sa_path = os.path.join(RAW, str(year), "samadult.zip")
    px_path = os.path.join(RAW, str(year), "personsx.zip")
    fx_path = os.path.join(RAW, str(year), "familyxx.zip")
    lay = lambda name: os.path.join(LAYOUTS, str(year), f"{name}.sas")

    sa_spec = parse_sas_colspecs(lay("samadult"), SAMADULT_VARS_2004)
    px_spec = parse_sas_colspecs(lay("personsx"), PERSONSX_VARS_2004)
    fx_spec = parse_sas_colspecs(lay("familyxx"), FAMILYXX_VARS_2004)
    for label, spec, wanted in [("samadult", sa_spec, SAMADULT_VARS_2004),
                                 ("personsx", px_spec, PERSONSX_VARS_2004),
                                 ("familyxx", fx_spec, FAMILYXX_VARS_2004)]:
        missing = [v for v in wanted if v not in spec]
        if missing:
            raise RuntimeError(f"2004 {label}: could not locate columns for {missing}")

    with open_source(sa_path) as fh:
        sa = read_fwf_vars(fh, sa_spec, string_vars=ID_STRINGS)
    with open_source(px_path) as fh:
        px = read_fwf_vars(fh, px_spec, string_vars=ID_STRINGS)
    with open_source(fx_path) as fh:
        fx = read_fwf_vars(fh, fx_spec, string_vars=ID_STRINGS)

    for d in (sa, px, fx):
        for c in ("HHX", "FMX"):
            d[c] = d[c].str.strip()
    sa["FPX"] = sa["FPX"].str.strip()
    px["FPX"] = px["FPX"].str.strip()

    merged = sa.merge(px, on=["HHX", "FMX", "FPX"], how="inner", suffixes=("", "_px"))
    merged = merged.merge(fx, on=["HHX", "FMX"], how="left", suffixes=("", "_fx"))
    merged["SRVY_YR"] = merged["SRVY_YR"].fillna(merged.get("SRVY_YR_px"))
    merged["PUBLICID"] = build_publicid(merged, "SRVY_YR", "HHX", "FMX", "FPX")
    merged = merged.rename(columns={"EDUC1": "EDUC_RAW", "ALCSTAT": "ALCSTAT_RAW"})
    merged["YEAR"] = year
    merged["ALC12MMO"] = np.nan  # not collected in the 2004 public extract
    return merged[OUTPUT_COLS]


def main():
    frames = []
    summary_rows = []
    for year in FIT_YEARS:
        print(f"== building {year} ==")
        if year == 2004:
            df = build_year_2004()
        else:
            df = build_year_self_contained(year)
        n_extract = len(df)

        lmf_path = os.path.join(RAW, str(year), f"NHIS_{year}_MORT_2019_PUBLIC.dat")
        lmf = read_lmf(lmf_path)

        merged = df.merge(lmf, on="PUBLICID", how="inner")
        n_linked = len(merged)

        merged = merged[merged["ELIGSTAT"] == 1]
        n_eligible = len(merged)

        merged = merged[(merged["AGE_P"] >= 25) & (merged["AGE_P"] <= 84)]
        n_age = len(merged)

        merged["sex"] = np.where(merged["SEX"] == 1, "male", np.where(merged["SEX"] == 2, "female", None))
        merged["education"] = merged["EDUC_RAW"].apply(educ_level)
        merged["income"] = merged["RAT_CAT"].apply(income_level)
        merged["smoking"] = merged.apply(lambda r: smoking_level(r["SMKSTAT2"], r["SMKQTY"]), axis=1)
        merged["bmi"] = merged["BMI"].apply(bmi_level)
        merged["exercise"] = merged.apply(
            lambda r: exercise_level(r["MODFREQW"], r["MODMIN"], r["VIGFREQW"], r["VIGMIN"], r["STRFREQW"]), axis=1)
        merged["alcohol"] = merged.apply(
            lambda r: alcohol_level(r["sex"], r["ALCSTAT_RAW"], r["ALC12MWK"], r["ALC12MMO"], r["ALC12MYR"], r["ALCAMT"]),
            axis=1)

        n_before_drop = len(merged)
        merged = merged.dropna(subset=["sex", "education", "smoking"])
        n_final = len(merged)

        summary_rows.append({
            "year": year, "n_extract": n_extract, "n_linked_to_lmf": n_linked,
            "n_eligible": n_eligible, "n_age25_84": n_age,
            "n_dropped_missing_sex_educ_smoke": n_before_drop - n_final,
            "n_final": n_final,
            "deaths": int(merged["MORTSTAT"].fillna(0).eq(1).sum()),
        })
        frames.append(merged)

    full = pd.concat(frames, ignore_index=True)
    keep_cols = [
        "PUBLICID", "YEAR", "sex", "AGE_P", "education", "income", "smoking", "bmi",
        "exercise", "alcohol",
        "WTFA_SA", "ELIGSTAT", "MORTSTAT", "DODQTR", "DODYEAR", "UCOD_LEADING",
    ]
    full = full[keep_cols].rename(columns={"YEAR": "srvy_yr", "AGE_P": "age_p"})

    out_path = os.path.join(WORK, "nhis_person.parquet")
    full.to_parquet(out_path, index=False)
    print(f"Wrote {out_path}: {len(full)} rows")

    summary = pd.DataFrame(summary_rows)
    summary_path = os.path.join(WORK, "build_summary.csv")
    summary.to_csv(summary_path, index=False)
    print(summary.to_string(index=False))
    print(f"\nTOTAL final N={summary['n_final'].sum()}  deaths={summary['deaths'].sum()}")


if __name__ == "__main__":
    main()
