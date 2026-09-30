# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""
Build out/gun_additive.json: excess annual hazard of death associated with
personally owning a handgun, modeled via firearm-relevant causes only
(suicide by any method + homicide by any method), since gun ownership has
no all-cause cohort mortality study.

Method (see docs/SOURCES.md for full citations):

1. Population rate r_pop(a), by sex, for suicide and homicide separately.
   - Suicide: NCHS Data Brief No. 509, "Suicide Mortality in the United
     States, 2002-2022" (Garnett & Curtin, Sept 2024), Data table for
     Figure 2 (females, report p.9) and Figure 3 (males, report p.10).
     True age x sex cross-tab, 2022, ages 10-14/15-24/25-44/45-64/65-74/75+.
     Ages 0-9: no published rate; treated as 0 (suicide deaths under 10 are
     negligible/not separately reported).
   - Homicide (REVISED 2026-09-24): NVSR Vol. 74 No. 10, "Deaths: Leading
     Causes for 2023" (Tejada-Vera, Bastian, Curtin; 2025), Table 1
     (report p.17-92) - a TRUE age-group x sex cross-tab ("All races, all
     origins", male/female rows; see sources_cause_shares.py for the
     parser). We reuse raw/published/nvsr74-10-table1-extracted.json
     (built by sources_cause_shares.py) and read its "homicide" rate
     directly for each (sex, age group) cell where "Assault (homicide)"
     was one of the top-10 causes of death - true for essentially all
     ages up to the mid-50s. Where homicide fell out of the top 10 (older
     ages: roughly 55+ for men, 45+ for women, where it is a small share
     of deaths anyway) we fall back to the OLD derivation - NVSR 74-04
     (2022) Table 8's age pattern x Table 10's national sex ratio - since
     no report gives an actual rate there either. This replaces the
     previous version of this script, which used the 2022 derivation for
     ALL ages; a project review found that approach distorted the overall
     cause-mix male/female split when reused for cause_shares.json, so we
     switched to the real cross-tab wherever it exists.

2. Relative risk (HR) of handgun ownership, by sex:
   - Suicide (any method), owners vs non-owners: Studdert et al., NEJM 2020,
     "Handgun Ownership and Suicide in California" (PMID 32492303) - male
     HR 3.34 (95% CI 3.13-3.56), female HR 7.16 (95% CI 6.22-8.24), from
     the results paragraph of the abstract (verified via NCBI E-utilities
     abstract text; full-text tables were paywalled and not fetched).
     Any-method HR is used deliberately so method substitution is captured.
   - Homicide (any method): Studdert et al., Annals of Internal Medicine
     2022, "Homicide Deaths Among Adult Cohabitants of Handgun Owners in
     California, 2004 to 2016" (PMID 35377715) - adjusted HR 2.33 (95% CI
     1.78-3.05). IMPORTANT: this HR is for COHABITANTS of handgun owners
     (the cohort excluded handgun owners themselves), not for owners. No
     owner-specific all-cause homicide HR exists in the literature (an
     owner's homicide risk from their own gun, e.g. in a confrontation
     gone wrong, is not separately estimated anywhere we could find). We
     apply the cohabitant HR to the "handgun_owner" level as the best
     documented, transparent proxy available, and flag this explicitly in
     notes/SOURCES.md rather than inventing an owner-specific number. No
     sex-specific overall HR was reported (only a sub-analysis of
     intimate-partner shootings, not used here), so the same HR is applied
     to both sexes.
   - Cross-check only (not used in the point estimate): Anglemyer, Horvath
     & Rutherford, Annals of Internal Medicine 2014 meta-analysis (PMID
     24592495) - pooled OR 3.24 (95% CI 2.41-4.40) for suicide and 2.00
     (95% CI 1.56-3.02) for homicide, household firearm access (any
     firearm, not handgun-specific, and odds ratios not hazard ratios).
     Both Studdert point estimates fall in/near this range for suicide;
     the homicide HR (2.33) is close to the Anglemyer pooled OR (2.00).

3. Handgun ownership prevalence p, by sex (no age breakdown available from
   an approved no-click-through source):
   - Pew Research Center, "For Most U.S. Gun Owners, Protection Is the
     Biggest Reason They Own a Gun" (Aug 16, 2023; PP_2023.08.16 report,
     p.8 chart "Nearly a third of U.S. adults say they personally own a
     gun") - 40% of men, 25% of women say they personally own A gun (any
     type), June 5-11 2023 survey.
   - Pew Research Center, "America's Complex Relationship With Guns"
     (2017) - 72% of gun owners say they own a handgun/pistol (population
     level, not broken out by sex).
   - Handgun ownership prevalence is estimated as p(sex) = P(own any gun |
     sex) * P(own a handgun | own a gun) = 0.40*0.72 = 0.288 (men), 0.25*
     0.72 = 0.18 (women). This assumes the handgun share among owners does
     not differ by sex (no sex-specific breakdown was found in an approved
     source) - flagged as an approximation.

4. For each sex, age, and cause (suicide, homicide) separately:
     r_non = r_pop / (1 - p + p*HR)
     r_own = HR * r_non
     delta_own  = r_own - r_pop
     delta_none = r_non - r_pop   (negative: population mean is pulled up
                                    by the smaller, higher-risk owner group)
   Then delta(level, sex, age) = delta_suicide(level, sex, age) +
   delta_homicide(level, sex, age).

Output matches the AdditiveFactor interface in docs/PLAN.md.
"""
import json
import math

OUT = "out/gun_additive.json"
BASELINE = "out/baseline_qx.json"

MAX_AGE = 110


def band_lookup(bands, age):
    """bands: list of (lower_bound_inclusive, rate), sorted ascending. Flat
    within each band up to the next lower bound (or MAX_AGE)."""
    rate = 0.0
    for lb, r in bands:
        if age >= lb:
            rate = r
        else:
            break
    return rate


# --- 1. Population rates (per 100,000/yr), converted to per-person below ---

# Suicide, NCHS Data Brief 509, Data table for Figure 2 (female, p.9) /
# Figure 3 (male, p.10), year 2022.
SUICIDE_FEMALE_BANDS = [
    (0, 0.0), (10, 1.9), (15, 5.8), (25, 7.9), (45, 8.6), (65, 6.0), (75, 4.6),
]
SUICIDE_MALE_BANDS = [
    (0, 0.0), (10, 2.8), (15, 21.1), (25, 29.6), (45, 29.5), (65, 27.2), (75, 43.9),
]

# Homicide fallback ONLY (NVSR 74-04, 2022): Table 8 age pattern (both
# sexes, report p.51) times Table 10 sex ratio (national totals, report
# p.71): male x(12.1/7.5), female x(2.9/7.5). Used only for (sex, age)
# cells where NVSR 74-10 Table 1 (below) doesn't have a real homicide rate
# (homicide not in the top 10 causes for that cell) and for age 0, which
# Table 1 doesn't cover at all.
HOMICIDE_FALLBACK_BANDS = [
    (0, 6.8), (1, 2.3), (5, 1.3), (15, 14.1), (25, 14.8), (35, 10.9),
    (45, 6.8), (55, 4.3), (65, 2.6), (75, 2.3), (85, 2.0),
]
HOMICIDE_MALE_RATIO = 12.1 / 7.5
HOMICIDE_FEMALE_RATIO = 2.9 / 7.5

# Real 2023 age x sex cross-tab (NVSR 74-10 Table 1), for suicide and
# homicide both - suicide is available at every age from Data Brief 509
# already (see SUICIDE_*_BANDS above), but we prefer Table 1's homicide
# rate whenever a cell has one, and fall back only where it's missing.
with open("raw/published/nvsr74-10-table1-extracted.json") as _f:
    _TABLE1 = json.load(_f)
_TABLE1_BANDS = [(1, "1-4"), (5, "5-9"), (10, "10-14"), (15, "15-19"), (20, "20-24"),
                 (25, "25-34"), (35, "35-44"), (45, "45-54"), (55, "55-64"),
                 (65, "65-74"), (75, "75-84"), (85, "85 and older")]


def _table1_band_for_age(age):
    label = _TABLE1_BANDS[0][1]
    for lb, lbl in _TABLE1_BANDS:
        if age >= lb:
            label = lbl
        else:
            break
    return label

# --- 2. Relative risks (hazard ratios) ---
HR_SUICIDE = {"male": 3.34, "female": 7.16}      # Studdert 2020 NEJM, any-method suicide
HR_HOMICIDE = {"male": 2.33, "female": 2.33}     # Studdert 2022 Annals IM, cohabitant HR applied to both sexes

# --- 3. Handgun ownership prevalence ---
P_ANY_GUN = {"male": 0.40, "female": 0.25}       # Pew 2023
HANDGUN_SHARE_OF_OWNERS = 0.72                    # Pew 2017
P_HANDGUN = {sex: P_ANY_GUN[sex] * HANDGUN_SHARE_OF_OWNERS for sex in P_ANY_GUN}


def r_pop_suicide(sex, age):
    bands = SUICIDE_FEMALE_BANDS if sex == "female" else SUICIDE_MALE_BANDS
    return band_lookup(bands, age) / 100000.0


def _homicide_fallback_2022(sex, age):
    total = band_lookup(HOMICIDE_FALLBACK_BANDS, age) / 100000.0
    ratio = HOMICIDE_MALE_RATIO if sex == "male" else HOMICIDE_FEMALE_RATIO
    return total * ratio


def r_pop_homicide(sex, age):
    if age == 0:
        return _homicide_fallback_2022(sex, age)  # Table 1 doesn't cover infants
    band = _table1_band_for_age(age)
    cell = _TABLE1[sex][band]
    if "homicide" in cell:
        return cell["homicide"] / 100000.0
    return _homicide_fallback_2022(sex, age)


def deltas_for_cause(sex, age, r_pop, hr):
    p = P_HANDGUN[sex]
    denom = 1 - p + p * hr
    r_non = r_pop / denom
    r_own = hr * r_non
    return r_own - r_pop, r_non - r_pop  # (delta_own, delta_none)


def build():
    delta = {"female": {"none": [], "handgun_owner": []}, "male": {"none": [], "handgun_owner": []}}
    for sex in ["female", "male"]:
        for age in range(0, MAX_AGE + 1):
            rp_s = r_pop_suicide(sex, age)
            rp_h = r_pop_homicide(sex, age)
            d_own_s, d_none_s = deltas_for_cause(sex, age, rp_s, HR_SUICIDE[sex])
            d_own_h, d_none_h = deltas_for_cause(sex, age, rp_h, HR_HOMICIDE[sex])
            delta[sex]["handgun_owner"].append(d_own_s + d_own_h)
            delta[sex]["none"].append(d_none_s + d_none_h)

    result = {
        "id": "gun",
        "label": "Gun in the home",
        "question": "Do you have a gun in your home?",
        "levels": [
            {"id": "none", "label": "No gun in the home"},
            {"id": "handgun_owner", "label": "I personally own a handgun",
             "help": "Modeled as excess risk via firearm suicide and homicide only (no all-cause cohort exists for gun ownership)."},
        ],
        "delta": delta,
        "source": (
            "Rates: NCHS Data Brief No. 509 (suicide, true age x sex cross-tab, "
            "2022) and NVSR 74-10 Deaths: Leading Causes for 2023, Table 1 "
            "(homicide, true age-group x sex cross-tab wherever homicide was a "
            "top-10 cause for that cell; NVSR 74-04 (2022) Tables 8 & 10 age "
            "pattern x sex ratio used only as a fallback for the remaining "
            "older-age cells and for age 0). HRs: Studdert et al. NEJM 2020 "
            "(suicide, PMID 32492303) and Studdert et al. Annals Intern Med 2022 "
            "(homicide among cohabitants of owners, PMID 35377715). Prevalence: "
            "Pew Research 2023 gun-owner report (personal gun ownership by sex) x "
            "Pew Research 2017 (share of owners who own a handgun)."
        ),
        "notes": [
            "Additive, cause-specific excess hazard (firearm-relevant causes only: "
            "suicide by any method + homicide by any method), not a multiplier on "
            "all-cause mortality. Population-weighted mean is NOT exactly zero here "
            "because P_HANDGUN is a flat sex-level prevalence with no age variation; "
            "see build_model.py for calibration handling in wave 2.",
            "Homicide HR (2.33) is from a cohort of COHABITANTS of handgun owners, "
            "not owners themselves (the source study's cohort explicitly excluded "
            "owners). Applied to the handgun_owner level as the best available "
            "documented, conservative proxy; true owner-specific homicide risk is "
            "unknown.",
            "Homicide rate by age x sex now uses NVSR 74-10 (2023) Table 1's real "
            "cross-tab wherever homicide ranked in that cell's top 10 causes of "
            "death (roughly ages 1-54 for both sexes, further for men). For older "
            "ages where homicide is a small enough share to drop out of the top "
            "10, we fall back to the 2022 derivation (Table 8 age pattern x Table "
            "10 national sex ratio) used throughout the previous version of this "
            "script - flagged because it assumes a constant male:female ratio "
            "across ages and mixes a 2022 rate into an otherwise-2023 model. CDC "
            "WONDER would have the true cross-tab everywhere but requires "
            "accepting a data-use agreement, which was out of scope per "
            "instructions.",
            "Handgun ownership prevalence combines two different Pew surveys "
            "(2023 personal ownership by sex x 2017 handgun share of gun owners, "
            "population-level, not sex-specific) - an approximation, not a single "
            "direct measurement.",
            "No age variation in ownership prevalence p(sex) - only sex-level data "
            "was available from an approved source.",
            "Cross-check only: Anglemyer et al. 2014 Annals IM meta-analysis pooled "
            "OR 3.24 (2.41-4.40) suicide, 2.00 (1.56-3.02) homicide (household "
            "firearm access, any firearm) - not used in point estimates.",
        ],
    }

    with open(OUT, "w") as f:
        json.dump(result, f, indent=2)
    print(f"Wrote {OUT}")
    return result


def sanity_check(gun_result):
    with open(BASELINE) as f:
        baseline = json.load(f)
    print("\n=== Sanity check: cumulative death probability age 30->80 ===")
    for sex in ["male", "female"]:
        qx = baseline["qx"][sex]
        h = [-math.log(1 - q) if q < 1 else 50.0 for q in qx]
        for level in ["none", "handgun_owner"]:
            d = gun_result["delta"][sex][level]
            surv = 1.0
            for age in range(30, 80):
                h_prof = h[age] + d[age]
                q_prof = 1 - math.exp(-h_prof)
                q_prof = min(max(q_prof, 0.0), 1.0)
                surv *= (1 - q_prof)
            cum_death = 1 - surv
            print(f"{sex:6s} {level:14s}: P(die 30->80) = {cum_death:.4f}")
    print()
    print("Sample deltas (annual excess hazard, handgun_owner level):")
    for sex in ["male", "female"]:
        for age in [20, 30, 50, 70]:
            print(f"  {sex} age {age}: delta_own={gun_result['delta'][sex]['handgun_owner'][age]:.6f}  "
                  f"delta_none={gun_result['delta'][sex]['none'][age]:.6f}")


if __name__ == "__main__":
    res = build()
    sanity_check(res)
