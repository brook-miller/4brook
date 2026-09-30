# /// script
# requires-python = ">=3.11"
# dependencies = ["pypdf"]
# ///
"""
Build out/cause_shares.json: population share of deaths by cause, at each
exact age 0-110, by sex. Matches the CauseModel.share field in
docs/PLAN.md's Model contract.

REVISION (2026-09-24): rebuilt from a real age x sex x cause cross-tab
(NVSR 74-10, "Deaths: Leading Causes for 2023", Table 1) after review found
the previous age-pattern x national-sex-ratio derivation (NVSR 74-04 Tables
8+10) distorted the male/female split, producing an asymmetric "other"
share (41-44% for men 65-90 vs 22-35% for women) that was an artifact of
assuming each cause's sex ratio is constant across ages. The old LCWK1
worktable series the coordinator pointed to is discontinued (last data
2015-2017, cdc.gov/nchs/nvss/mortality_tables.htm says "beginning with the
2008 data year, many annual tables are no longer produced... use CDC
WONDER"); NVSR 74-10's Table 1 is the modern replacement and DOES give a
true age x sex cross-tab with no data-use agreement.

Sources (raw/published/):
  nvsr74-10-leading-causes-2023.pdf   - NVSR Vol 74 No 10 (2025-09-16),
    "Deaths: Leading Causes for 2023" (Tejada-Vera, Bastian, Curtin).
    Table 1 (report p.17-92): rank, number, percent, and death rate for
    the top 10 causes of death, by 5-year-ish age group (1-4, 5-9, 10-14,
    15-19, 20-24, 25-34, 35-44, 45-54, 55-64, 65-74, 75-84, 85+) x sex
    (both sexes/male/female) x race/Hispanic origin. We use only the "All
    races, all origins" x male/female rows.
  nvsr74-10-table1-extracted.json    - our own mechanical transcription of
    Table 1's "All races, all origins" male/female rows for the 9 causes
    we track (produced by parsing the PDF text; see parse_nvsr74_10_table1()
    below, which is re-runnable against the PDF if the extracted JSON needs
    to be regenerated).
  nvsr74-04-deaths-final-2022.pdf    - NVSR Vol 74 No 4 (2025-06-10),
    "Deaths: Final Data for 2022". Used ONLY as a fallback (2022, not 2023
    - no 2023 equivalent of these detailed tables was found; flagged) for:
      (a) age 0 (under 1) - NVSR 74-10's Table 1 does not cover infants
          (they get their own leading-causes-of-infant-death table);
      (b) any (sex, age group, cause) cell where the cause did not crack
          the top 10 in NVSR 74-10 Table 1 (mainly alzheimers/respiratory/
          diabetes/stroke at young ages, and suicide/homicide at older
          ages, 55-64+ for homicide and 65+ for suicide - all cases where
          the true rate is small, bounded above by the 10th-ranked cause's
          rate for that cell);
      (c) firearm fraction of suicide+homicide by age x sex - no report we
          found (2022 or 2023) breaks out firearm-specific sub-rates by
          age AND sex simultaneously; NVSR 74-04 Table 8 (age pattern) x
          Table 10 (national sex ratio) remains the best available proxy,
          same derivation method as before, now isolated to just this one
          piece instead of the whole cause-share computation.
"""
import json
import re

OUT = "out/cause_shares.json"
MAX_AGE = 110

CAUSES = ["heart", "cancer", "respiratory", "stroke", "alzheimers", "diabetes",
          "unintentional_injury", "suicide_homicide", "other"]

NAME_MAP = {
    "All causes": "allcause",
    "Diseases of heart": "heart",
    "Malignant neoplasms": "cancer",
    "Chronic lower respiratory diseases": "respiratory",
    "Cerebrovascular diseases": "stroke",
    "Alzheimer disease": "alzheimers",
    "Diabetes mellitus": "diabetes",
    "Accidents (unintentional injuries)": "unintentional_injury",
    "Intentional self-harm (suicide)": "suicide",
    "Assault (homicide)": "homicide",
}

# Table 1 age-group lower bounds (exact age, inclusive), in the order they appear
TABLE1_BANDS = [(1, "1-4"), (5, "5-9"), (10, "10-14"), (15, "15-19"), (20, "20-24"),
                 (25, "25-34"), (35, "35-44"), (45, "45-54"), (55, "55-64"),
                 (65, "65-74"), (75, "75-84"), (85, "85 and older")]


def parse_nvsr74_10_table1(pdf_path="raw/published/nvsr74-10-leading-causes-2023.pdf"):
    """Re-runnable extraction of Table 1's 'All races, all origins' male/
    female blocks from the NVSR 74-10 PDF. Returns {sex: {age_group: {bucket: rate}}}.
    Table 1 spans report pages 17-92 (pdf index 16-91)."""
    from pypdf import PdfReader
    r = PdfReader(pdf_path)
    text = "\n".join(r.pages[i].extract_text() or "" for i in range(16, 92))
    lines = text.split("\n")

    HEADER_RE = re.compile(r"^All races, all origins, (both sexes|male|female), (.+)$")
    SECTION_MARK_RE = re.compile(r",\s*(both sexes|male|female),")
    # dot-leader rows: "<rank or ...> <cause name> . . . (ICD codes) <num> <pct> <rate>"
    # number/rate can contain thousands commas (e.g. "1,213.4"), so allow commas in all 3 trailing groups
    ROW_RE = re.compile(r"^(\.\.\.|\d{1,2})\s+(.+?)\s+(?:\.\s*){3,}.*?([\d,]+)\s+([\d.]+)\s+([\d,.]+)\s*$")

    def clean_age(a):
        a = a.strip()
        a = re.sub(r"(?<=[a-zA-Z])\d+$", "", a).strip()  # drop footnote superscript, e.g. "ages5" -> "ages"
        a = re.sub(r"(\d)\D+(\d)", r"\1-\2", a)  # normalize any dash variant between two numbers
        return a

    blocks = {}
    current_key = None
    for ln in lines:
        ln = ln.rstrip()
        m = HEADER_RE.match(ln)
        if m:
            current_key = (m.group(1), clean_age(m.group(2)))
            blocks[current_key] = []
            continue
        if SECTION_MARK_RE.search(ln):
            current_key = None
            continue
        if current_key is None:
            continue
        m2 = ROW_RE.match(ln)
        if m2:
            rank, name, num, pct, rate = m2.groups()
            blocks[current_key].append({"name": name.strip(), "rate": float(rate.replace(",", ""))})

    out = {"male": {}, "female": {}}
    for sex in ["male", "female"]:
        for lb, age_label in TABLE1_BANDS:
            rows = blocks.get((sex, age_label), [])
            found = {}
            for row in rows:
                bucket = NAME_MAP.get(row["name"])
                if bucket:
                    found[bucket] = row["rate"]
            out[sex][age_label] = found
    return out


# --- 2022 fallback data (NVSR 74-04), for gap-filling + age 0 + firearm fraction ---
# Table 2, report p.25 (true age x sex all-cause rate); reused for age 0 only here.
ALLCAUSE_2022_AGE0 = {"male": 603.9, "female": 510.0}

# Table 8, report p.51-ish (age pattern, total both sexes); bands: <1,1-4,5-14,15-24,
# 25-34,35-44,45-54,55-64,65-74,75-84,85+
FALLBACK_AGE_BANDS_2022 = [0, 1, 5, 15, 25, 35, 45, 55, 65, 75, 85]
CAUSE_AGE_PATTERN_2022 = {
    "heart":                [6.5, 0.7, 0.5, 1.9, 8.3, 28.1, 79.9, 203.7, 415.7, 1016.6, 3835.8],
    "cancer":                [1.1, 1.8, 2.0, 3.2, 8.0, 25.6, 82.5, 249.8, 529.4, 979.3, 1573.5],
    "respiratory":           [0.0, 0.3, 0.3, 0.4, 0.8, 1.7, 7.4, 40.7, 114.6, 283.9, 575.8],
    "stroke":                [2.4, 0.3, 0.2, 0.4, 1.3, 4.9, 13.8, 33.7, 84.0, 265.0, 1043.9],
    "alzheimers":            [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.3, 3.5, 26.7, 206.2, 1131.5],
    "diabetes":              [0.0, 0.0, 0.1, 0.7, 2.6, 6.6, 18.2, 41.4, 79.8, 150.6, 287.3],
    "unintentional_injury":  [36.8, 8.7, 4.0, 33.1, 72.7, 84.6, 77.6, 80.8, 68.5, 127.8, 417.4],
    "suicide":               [0.0, 0.0, 1.2, 13.6, 19.0, 18.7, 19.2, 18.7, 16.0, 20.3, 23.0],
    "homicide":              [6.8, 2.3, 1.3, 14.1, 14.8, 10.9, 6.8, 4.3, 2.6, 2.3, 2.0],
}
# Table 10, report p.62-71 (national sex totals, "Total1" column)
CAUSE_SEX_TOTALS_2022 = {
    "heart":               {"total": 210.9, "male": 234.0, "female": 188.2},
    "cancer":               {"total": 182.5, "male": 193.2, "female": 172.0},
    "respiratory":          {"total": 44.2, "male": 41.7, "female": 46.7},
    "stroke":               {"total": 49.6, "male": 43.5, "female": 55.7},
    "alzheimers":           {"total": 36.0, "male": 22.7, "female": 49.2},
    "diabetes":             {"total": 30.4, "male": 34.8, "female": 26.0},
    "unintentional_injury": {"total": 68.1, "male": 91.7, "female": 44.9},
    "suicide":              {"total": 14.8, "male": 23.8, "female": 6.1},
    "homicide":              {"total": 7.5, "male": 12.1, "female": 2.9},
}
# Firearm sub-rows, same two 2022 tables - no 2023/age x sex source found for these
FIREARM_AGE_PATTERN_2022 = {
    "suicide_firearm":  [0.0, 0.0, 0.4, 7.3, 9.3, 8.6, 9.5, 10.5, 10.5, 15.3, 17.7],
    "homicide_firearm": [0.0, 0.5, 1.0, 13.1, 12.8, 8.8, 4.8, 2.6, 1.2, 0.9, 0.6],
}
FIREARM_SEX_TOTALS_2022 = {
    "suicide_firearm":  {"total": 8.1, "male": 14.2, "female": 2.1},
    "homicide_firearm": {"total": 5.9, "male": 9.9, "female": 1.9},
}


def band_value(bands, values, age):
    idx = 0
    for i, lb in enumerate(bands):
        if age >= lb:
            idx = i
        else:
            break
    return values[idx]


def fallback_rate_2022(cause, age, sex):
    base = band_value(FALLBACK_AGE_BANDS_2022, CAUSE_AGE_PATTERN_2022[cause], age)
    ratio = CAUSE_SEX_TOTALS_2022[cause][sex] / CAUSE_SEX_TOTALS_2022[cause]["total"]
    return base * ratio


def firearm_fallback_rate_2022(key, age, sex):
    base = band_value(FALLBACK_AGE_BANDS_2022, FIREARM_AGE_PATTERN_2022[key], age)
    ratio = FIREARM_SEX_TOTALS_2022[key][sex] / FIREARM_SEX_TOTALS_2022[key]["total"]
    return base * ratio


def table1_band_for_age(age):
    """Returns the Table 1 age-group label covering this exact age (age must be >= 1)."""
    label = TABLE1_BANDS[0][1]
    for lb, lbl in TABLE1_BANDS:
        if age >= lb:
            label = lbl
        else:
            break
    return label


def build(table1):
    share = {"female": {c: [] for c in CAUSES}, "male": {c: [] for c in CAUSES}}
    firearm_fraction = {"female": [], "male": []}
    gap_fills = []  # for reporting

    for sex in ["female", "male"]:
        for age in range(0, MAX_AGE + 1):
            named_rates = {}
            if age == 0:
                allcause = ALLCAUSE_2022_AGE0[sex]
                for cause in ["heart", "cancer", "respiratory", "stroke", "alzheimers",
                              "diabetes", "unintentional_injury", "suicide", "homicide"]:
                    named_rates[cause] = fallback_rate_2022(cause, age, sex)
                gap_fills.append((sex, age, "ALL (age 0, no Table 1 coverage)"))
            else:
                band_label = table1_band_for_age(age)
                cell = table1[sex][band_label]
                allcause = cell.get("allcause")
                if allcause is None:
                    # extremely defensive fallback; should not happen given our extraction
                    allcause = sum(fallback_rate_2022(c, age, sex) for c in CAUSE_AGE_PATTERN_2022)
                for cause in ["heart", "cancer", "respiratory", "stroke", "alzheimers",
                              "diabetes", "unintentional_injury", "suicide", "homicide"]:
                    if cause in cell:
                        named_rates[cause] = cell[cause]
                    else:
                        named_rates[cause] = fallback_rate_2022(cause, age, sex)
                        gap_fills.append((sex, age, cause))

            suicide_homicide = named_rates["suicide"] + named_rates["homicide"]
            eight_buckets = {
                "heart": named_rates["heart"],
                "cancer": named_rates["cancer"],
                "respiratory": named_rates["respiratory"],
                "stroke": named_rates["stroke"],
                "alzheimers": named_rates["alzheimers"],
                "diabetes": named_rates["diabetes"],
                "unintentional_injury": named_rates["unintentional_injury"],
                "suicide_homicide": suicide_homicide,
            }
            other = max(0.0, allcause - sum(eight_buckets.values()))
            eight_buckets["other"] = other

            total = sum(eight_buckets.values())
            for c in CAUSES:
                share[sex][c].append(eight_buckets[c] / total if total > 0 else 0.0)

            fs = firearm_fallback_rate_2022("suicide_firearm", age, sex)
            fh = firearm_fallback_rate_2022("homicide_firearm", age, sex)
            firearm_fraction[sex].append((fs + fh) / suicide_homicide if suicide_homicide > 0 else 0.0)

    result = {
        "source": (
            "Primary: NCHS, National Vital Statistics Reports, Vol. 74 No. 10, "
            "\"Deaths: Leading Causes for 2023\" (Tejada-Vera B, Bastian BA, "
            "Curtin SC; 2025), Table 1, report p.17-92 - a true age-group x sex "
            "x cause cross-tab (\"All races, all origins\" rows), read directly "
            "(not derived). Fallback (age 0, causes outside the top 10 for a "
            "given age x sex cell, and firearm-specific sub-rates): NVSR Vol 74 "
            "No 4, \"Deaths: Final Data for 2022\" (Xu et al. 2025), Tables 2, "
            "8, and 10 - one year earlier than the primary source because no "
            "2023 equivalent of these detailed tables (or of firearm-specific "
            "age x sex rates) was found. See notes."
        ),
        "year": 2023,
        "share": share,
        "notes": [
            "Values are flat within NVSR 74-10 Table 1's published age groups "
            "(1-4,5-9,10-14,15-19,20-24,25-34,35-44,45-54,55-64,65-74,75-84,85+); "
            "no smoothing applied. Age 0 (under 1) is not covered by Table 1 "
            "(infant deaths are ranked separately in that report) and uses the "
            "2022 fallback method described below.",
            "For the 8 major causes (heart, cancer, respiratory, stroke, "
            "alzheimers, diabetes, unintentional_injury) plus suicide and "
            "homicide separately, the rate is the REAL, directly-published "
            "death rate for that exact age group x sex from NVSR 74-10 Table 1, "
            "whenever that cause was in the top 10 causes for that cell (true "
            "for the large majority of cells - all of heart/cancer/"
            "unintentional_injury across all ages, and suicide/homicide "
            "through late-middle age).",
            "'other' is a residual: NVSR 74-10 Table 1's own 'All causes' rate "
            "for that age x sex, minus the sum of the 8 named-cause + "
            "suicide_homicide rates (using real Table 1 values wherever "
            "available). Shares are renormalized to sum to exactly 1.",
            "Gap-filling (2022 fallback, same age-pattern x national-sex-ratio "
            "method as the earlier version of this script) is used ONLY when a "
            "cause did not crack the top 10 for a given (sex, age group) cell "
            "in Table 1 - i.e., its true rate is small, bounded above by that "
            "cell's 10th-ranked cause. This mainly affects: alzheimers/"
            "respiratory/diabetes/stroke at young ages (genuinely near zero), "
            "suicide for males 65+ and females 65+, and homicide for males "
            "55+ and females 45+ (also small at those ages - homicide is <2% "
            "of deaths past age 55 in every published breakdown we saw). See "
            "meta.gapFillCells for the exact list.",
            "suicide_homicide = intentional self-harm (suicide) + assault "
            "(homicide), matching the plan's CauseId and the gun additive "
            "factor's target cause (additiveCause: {gun: 'suicide_homicide'}).",
            "Age 0 uses 2022 data (NVSR 74-04 Tables 2/8/10) throughout, since "
            "NVSR 74-10 Table 1 does not cover infants; this is a small share "
            "of app users (the model's input range is ages 25-90 per PLAN.md) "
            "so the impact is minimal.",
        ],
        "meta": {
            "gapFillCells": [f"{s}/{a}/{c}" for s, a, c in gap_fills if a != 0][:200],
            "gapFillCellCount": len([g for g in gap_fills if g[1] != 0]),
            "age0UsesFallback": True,
        },
        "firearm_fraction_of_suicide_homicide": {
            "description": (
                "Fraction of (suicide + homicide) deaths that involved a "
                "firearm, by sex and exact age. No report (2022 or 2023) we "
                "found breaks out firearm-specific rates by age AND sex "
                "simultaneously without a CDC WONDER data-use agreement, so "
                "this is still DERIVED: NVSR 74-04 (2022) Table 8's 'by "
                "discharge of firearms' age pattern (total, both sexes) x "
                "Table 10's national sex ratio for those same sub-rows. "
                "Flagged as lower-confidence than the main cause shares above."
            ),
            "female": firearm_fraction["female"],
            "male": firearm_fraction["male"],
        },
    }

    with open(OUT, "w") as f:
        json.dump(result, f, indent=2)
    print(f"Wrote {OUT}")
    print(f"Gap-filled cells (excl. age 0): {len([g for g in gap_fills if g[1] != 0])}")
    return result


def sanity_report(result):
    print("\n=== Cause mix sanity check: ages 50, 65, 80, 90, by sex ===")
    for sex in ["male", "female"]:
        for age in [50, 65, 80, 90]:
            print(f"\n{sex}, age {age}:")
            row = {c: result["share"][sex][c][age] for c in CAUSES}
            for c, v in sorted(row.items(), key=lambda kv: -kv[1]):
                print(f"  {c:22s} {v*100:5.1f}%")
            print(f"  firearm share of suicide+homicide: {result['firearm_fraction_of_suicide_homicide'][sex][age]*100:.1f}%")


if __name__ == "__main__":
    table1 = parse_nvsr74_10_table1()
    with open("raw/published/nvsr74-10-table1-extracted.json", "w") as f:
        json.dump(table1, f, indent=2)
    res = build(table1)
    sanity_report(res)
