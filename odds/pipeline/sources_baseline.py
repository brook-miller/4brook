# /// script
# requires-python = ">=3.11"
# dependencies = ["openpyxl"]
# ///
"""
Build out/baseline_qx.json from NCHS "United States Life Tables, 2023"
(National Vital Statistics Reports, Vol. 74, No. 6, published 2025-07-15).

Source files (downloaded from CDC FTP, official NCHS distribution):
  raw/published/nvsr74-06-Table02.xlsx  - Table 2, Life table for males: United States, 2023
  raw/published/nvsr74-06-Table03.xlsx  - Table 3, Life table for females: United States, 2023
  raw/published/nvsr74-06-fulltext.pdf  - full NVSR report text

NCHS publishes qx for single years of age 0-99, then a single open interval
"100 and older" with qx listed as 1 by table convention (not a literal annual
death probability at 100 - it is the terminal state of the life table; ex
at that row, ~2.0-2.3 years, is the true remaining life expectancy for that
open group). The model contract needs single-year qx out to age 110 with
qx[110] forced to 1. We extend ages 100-109 with a Kannisto model (logistic
old-age mortality model, standard in demography - e.g. Human Mortality
Database method - for extrapolating beyond the oldest reliable single-year
data), fit by OLS on logit(qx) ~ age using the published single-year qx for
ages 85-99 (15 points) per sex. Age 110 is then forced to qx = 1 per the
model contract.
"""
import json
import re
import statistics as stats

import openpyxl

RAW = "raw/published"
OUT = "out/baseline_qx.json"

SOURCE_LABEL = (
    "NCHS, National Vital Statistics Reports, Vol. 74 No. 6, "
    "\"United States Life Tables, 2023\" (published 2025-07-15), "
    "Table 2 (males) and Table 3 (females)"
)
SOURCE_URL_BASE = "https://ftp.cdc.gov/pub/Health_Statistics/NCHS/Publications/NVSR/74-06/"


def extract(path):
    wb = openpyxl.load_workbook(path, data_only=True)
    ws = wb.active
    rows = list(ws.iter_rows(values_only=True))
    out = {}
    ex_by_age = {}
    for row in rows[3:]:
        label = row[0]
        if not label or not isinstance(label, str):
            continue
        if "SOURCE" in label:
            break
        qx = row[1]
        ex = row[6]
        if "and older" in label:
            age = 100
        else:
            m = re.match(r"(\d+)", label)
            if not m:
                continue
            age = int(m.group(1))
        out[age] = float(qx)
        ex_by_age[age] = float(ex)
    return out, ex_by_age


def logit(p):
    return __import__("math").log(p / (1 - p))


def inv_logit(z):
    import math
    return 1 / (1 + math.exp(-z))


def fit_kannisto(qx_by_age, fit_ages):
    """OLS fit of logit(qx) = ln(a) + b*age on the given ages; returns (ln_a, b)."""
    xs = fit_ages
    ys = [logit(qx_by_age[a]) for a in xs]
    n = len(xs)
    mean_x = sum(xs) / n
    mean_y = sum(ys) / n
    sxy = sum((x - mean_x) * (y - mean_y) for x, y in zip(xs, ys))
    sxx = sum((x - mean_x) ** 2 for x in xs)
    b = sxy / sxx
    ln_a = mean_y - b * mean_x
    return ln_a, b


def extend_to_110(qx_0_99):
    """qx_0_99: dict age(0..100)->qx, where 100 is the NCHS open-interval row
    (qx=1 by convention, not used in the fit). Returns dict age(0..110)->qx."""
    fit_ages = list(range(85, 100))  # 85..99 inclusive, single-year published qx
    ln_a, b = fit_kannisto(qx_0_99, fit_ages)
    full = {a: qx_0_99[a] for a in range(0, 100)}
    for a in range(100, 110):
        full[a] = inv_logit(ln_a + b * a)
    full[110] = 1.0
    return full, (ln_a, b)


def life_table_ex(qx_by_age, max_age):
    """Standard forward recursion, ax=0.5 (uniform deaths within year of age),
    to compute lx, dx, Lx, Tx, ex from a qx vector age 0..max_age (qx[max_age]=1)."""
    lx = {0: 100000.0}
    dx = {}
    Lx = {}
    for a in range(0, max_age + 1):
        q = qx_by_age[a]
        d = lx[a] * q
        dx[a] = d
        if a < max_age:
            lx[a + 1] = lx[a] - d
            Lx[a] = lx[a] - 0.5 * d
        else:
            Lx[a] = lx[a] - 0.5 * d  # terminal row, ax=0.5 (all mass by 110 by construction)
    Tx = {}
    running = 0.0
    for a in range(max_age, -1, -1):
        running += Lx[a]
        Tx[a] = running
    ex = {a: Tx[a] / lx[a] for a in lx}
    return ex


def main():
    male_qx, male_ex_pub = extract(f"{RAW}/nvsr74-06-Table02.xlsx")
    female_qx, female_ex_pub = extract(f"{RAW}/nvsr74-06-Table03.xlsx")

    male_full, male_fit = extend_to_110(male_qx)
    female_full, female_fit = extend_to_110(female_qx)

    male_ex = life_table_ex(male_full, 110)
    female_ex = life_table_ex(female_full, 110)

    result = {
        "source": SOURCE_LABEL,
        "year": 2023,
        "maxAge": 110,
        "qx": {
            "female": [female_full[a] for a in range(0, 111)],
            "male": [male_full[a] for a in range(0, 111)],
        },
        "extension": {
            "method": "Kannisto logistic model: logit(qx) = ln(a) + b*age, "
                      "OLS-fit on published single-year qx for ages 85-99 per sex; "
                      "ages 100-109 extrapolated; age 110 forced to qx=1 per model contract. "
                      "NCHS 2023 tables report only an open '100 and older' interval.",
            "fit_ages": [85, 99],
            "male": {"ln_a": male_fit[0], "b": male_fit[1]},
            "female": {"ln_a": female_fit[0], "b": female_fit[1]},
        },
    }

    with open(OUT, "w") as f:
        json.dump(result, f, indent=2)

    print("=== Validation: life expectancy from constructed qx[0..110] vs NCHS published ex ===")
    print(f"male   e0: constructed={male_ex[0]:.3f}  published={male_ex_pub[0]:.3f}  diff={male_ex[0]-male_ex_pub[0]:+.4f}")
    print(f"male   e65: constructed={male_ex[65]:.3f}  published={male_ex_pub[65]:.3f}  diff={male_ex[65]-male_ex_pub[65]:+.4f}")
    print(f"female e0: constructed={female_ex[0]:.3f}  published={female_ex_pub[0]:.3f}  diff={female_ex[0]-female_ex_pub[0]:+.4f}")
    print(f"female e65: constructed={female_ex[65]:.3f}  published={female_ex_pub[65]:.3f}  diff={female_ex[65]-female_ex_pub[65]:+.4f}")
    print()
    print("=== Kannisto extension sample qx (male / female) ===")
    for a in [85, 90, 95, 99, 100, 102, 105, 108, 109, 110]:
        print(f"age {a}: male={male_full[a]:.5f}  female={female_full[a]:.5f}")
    print()
    print(f"Wrote {OUT}")


if __name__ == "__main__":
    main()
