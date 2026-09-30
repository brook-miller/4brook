# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""
Wave 2 assembly: read every pipeline output under odds/pipeline/out/ and
assemble src/odds/data/model.json exactly matching the OddsModel contract in
odds/docs/PLAN.md (and src/odds/model/types.ts, which the design agent built
against it -- this script also honors the app's "not_sure" convention: every
Factor/AdditiveFactor's `levels` list gets a trailing
{id:'not_sure', ...} entry, matching src/odds/data/mockModel.ts).

Inputs (all re-read fresh on every run -- safe to rerun after any upstream
out/*.json changes):
    out/baseline_qx.json    (sources agent)
    out/nhis_model.json     (this agent -- factors + calibration + prevalence)
    out/gun_additive.json   (sources agent)
    out/cause_shares.json   (sources agent)
    out/nhis_causes.json    (this agent -- per-cause logHR + calibration)
    out/benchmarks.json     (sources agent)

Rules applied here (per Brook, 2026-09-24, rounds 1-3):
    - Drop 'former_unknown' (smoking) and 'missing' (income/bmi/exercise/
      alcohol) from the user-facing `levels`/logHR/se/prevalence -- they
      stay baked into calibration (already computed with the mixture) but
      aren't offered as a choice. Prevalence is renormalized over the
      remaining levels.
    - Shorter level labels (all 6 factors + gun), long text moved to `help`.
    - `lever` built on smoking/bmi/exercise/alcohol/education/income/gun --
      "changes that move your odds" (round 3, new `Lever` contract field).
    - `causes.share` smoothed between NCHS age-group midpoints (round 3) so
      the cause-mix chart doesn't step at group boundaries.
    - causes.list covers 9 CauseIds; suicide_homicide reuses the 'other'
      cause's logHR and calibration (UCOD_LEADING doesn't separate them).
    - additiveCause = { gun: 'suicide_homicide' }.
    - meta.sources: one entry per source actually used (from docs/SOURCES.md
      plus the NHIS/LMF sources this agent used directly, and the two
      round-3 PubMed sanity-check papers), real https URLs.
    - meta.notes gets the sample-size line, the Jha survival-benchmark line
      (recomputed fresh from the assembled model, not trusted from a
      previous run), and (round 3) an alcohol J-curve caveat.
    - Every numeric array is rounded before writing, to shrink the bundled
      JSON (see apply_rounding).

Usage:
    uv run build_model.py

Writes src/odds/data/model.json. Does not touch anything else under
src/odds/ (owned by the design agent).
"""
import os
import sys
import json
import math
import copy
import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")
REPO_ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
DEST = os.path.join(REPO_ROOT, "src", "odds", "data", "model.json")

MAXAGE = 110
NOT_SURE_LEVEL = {"id": "not_sure", "label": "Not sure",
                   "help": "Uses the population-average risk for people your age and sex."}

DROP_LEVELS = {
    "smoking": {"former_unknown"}, "income": {"missing"}, "bmi": {"missing"},
    "exercise": {"missing"}, "alcohol": {"missing"},
}


# Level label/help overrides, per Brook 2026-09-24 (shorter labels, long text
# moved into `help`).
SMOKING_LEVEL_LABELS = {
    "never": ("Never", None),
    "current": ("Current", "Currently smoke cigarettes."),
    "former_lt10": ("Quit <10 yrs ago", "Quit smoking less than 10 years ago."),
    "former_10to19": ("Quit 10-19 yrs ago", "Quit smoking 10 to 19 years ago."),
    "former_20plus": ("Quit 20+ yrs ago", "Quit smoking 20 or more years ago."),
}
EDUCATION_LEVEL_LABELS = {
    "less_than_hs": "No HS diploma",
    "hs_ged": "HS / GED",
    "some_college": "Some college / associate",
    "ba_plus": "Bachelor's+",
}
INCOME_LEVEL_LABELS = {
    "lt2": ("Under $60k", "Below about 2x the federal poverty line for a family of four (roughly $40k for a couple)."),
    "p2to5": ("$60k-150k", "Between about 2x and 5x the federal poverty line for a family of four."),
    "ge5": ("$150k+", "At or above about 5x the federal poverty line for a family of four (roughly $100k for a couple)."),
}
BMI_LEVEL_LABELS = {
    "underweight": ("Under 18.5", "Underweight"),
    "normal": ("18.5-25", "Normal weight"),
    "overweight": ("25-30", "Overweight"),
    "obese1": ("30-35", "Obese"),
    "obese2": ("35+", "Severely obese"),
}
BMI_QUESTION = "BMI"
GUN_QUESTION = "Do you personally own a handgun?"
GUN_LEVEL_LABELS = {
    "none": ("No", "Includes people who live with a gun owner; the model doesn't separate them."),
    "handgun_owner": ("Yes", None),  # keep gun_additive.json's existing help text for this level
}

EXERCISE_QUESTION = "How much do you exercise in your free time?"
EXERCISE_LEVEL_LABELS = {
    "inactive": ("None", "No regular moderate or vigorous leisure-time activity."),
    "some": ("Under 150 min/wk", "Some activity, but under 150 minutes/week of moderate-equivalent exercise (vigorous minutes count double)."),
    "aerobic": ("150+ min/wk", "150+ minutes/week of moderate or vigorous activity (vigorous minutes count double), without regular strength training."),
    "aerobic_strength": ("150+ min/wk + strength 2x/wk", "150+ minutes/week of moderate or vigorous activity (vigorous minutes count double), plus muscle-strengthening activity 2 or more times/week."),
}
ALCOHOL_QUESTION = "How much do you drink?"
ALCOHOL_LEVEL_LABELS = {
    "never": ("Never drank", "Fewer than 12 drinks in your entire life."),
    "former": ("Used to drink", "Includes people who quit drinking for any reason, including because of illness -- so this group's outcomes can look worse than their past drinking would suggest."),
    "light": ("Light (up to 3/wk)", "Up to 3 drinks/week."),
    "moderate": ("Moderate", "Up to 14 drinks/week for men, up to 7 drinks/week for women."),
    "heavy": ("Heavy", "More than 14 drinks/week for men, more than 7 drinks/week for women."),
}

# Data-driven "changes that move your odds" (Brook, 2026-09-24, round 3).
# Never map to a lever target that isn't a real improvement (e.g. anything ->
# alcohol 'former', which carries sick-quitter bias; or -> 'never', which
# isn't a reachable change for a current drinker).
LEVERS = {
    "smoking": {"to": {"current": "quit_now"}, "phrase": "Quit smoking", "actionable": True},
    "bmi": {"to": {"underweight": "normal", "overweight": "normal", "obese1": "normal", "obese2": "normal"},
            "phrase": "Get to a healthy weight", "actionable": True},
    "exercise": {"to": {"inactive": "aerobic_strength", "some": "aerobic_strength", "aerobic": "aerobic_strength"},
                 "phrase": "Exercise 150+ min a week, plus strength training", "actionable": True},
    "alcohol": {"to": {"heavy": "light", "moderate": "light"}, "phrase": "Cut back to light drinking", "actionable": True},
    "education": {"to": {"less_than_hs": "ba_plus", "hs_ged": "ba_plus", "some_college": "ba_plus"},
                  "phrase": "A bachelor's degree", "actionable": False},
    "income": {"to": {"lt2": "ge5", "p2to5": "ge5"}, "phrase": "Household income $150k+", "actionable": False},
}
GUN_LEVER = {"to": {"handgun_owner": "none"}, "phrase": "Don't keep a handgun", "actionable": True}


def load(name):
    with open(os.path.join(OUT, name)) as f:
        return json.load(f)


def renormalize_prevalence(level_ids, prevalence_by_sex):
    """After dropping some levels, rescale the remaining ones to sum to 1 at
    every age. No-op (division by ~1) when the dropped levels had ~0 share,
    which is the case for both drops here (see docs/MODEL.md)."""
    out = {}
    for sex, by_level in prevalence_by_sex.items():
        kept = {lvl: by_level[lvl] for lvl in level_ids if lvl in by_level}
        n_ages = len(next(iter(kept.values())))
        totals = [sum(kept[lvl][a] for lvl in kept) for a in range(n_ages)]
        out[sex] = {}
        for lvl, arr in kept.items():
            out[sex][lvl] = [
                (arr[a] / totals[a]) if totals[a] > 0 else 0.0
                for a in range(n_ages)
            ]
    return out


def trim_factor(factor: dict) -> dict:
    fac = copy.deepcopy(factor)
    fid = fac["id"]
    drop = DROP_LEVELS.get(fid, set())

    fac["levels"] = [lvl for lvl in fac["levels"] if lvl["id"] not in drop]

    if fid == "smoking":
        for lvl in fac["levels"]:
            if lvl["id"] in SMOKING_LEVEL_LABELS:
                label, help_text = SMOKING_LEVEL_LABELS[lvl["id"]]
                lvl["label"] = label
                if help_text:
                    lvl["help"] = help_text
                else:
                    lvl.pop("help", None)
    if fid == "education":
        for lvl in fac["levels"]:
            lvl["label"] = EDUCATION_LEVEL_LABELS.get(lvl["id"], lvl["label"])
    if fid == "income":
        for lvl in fac["levels"]:
            if lvl["id"] in INCOME_LEVEL_LABELS:
                label, help_text = INCOME_LEVEL_LABELS[lvl["id"]]
                lvl["label"] = label
                lvl["help"] = help_text
    if fid == "bmi":
        fac["question"] = BMI_QUESTION
        for lvl in fac["levels"]:
            if lvl["id"] in BMI_LEVEL_LABELS:
                label, help_text = BMI_LEVEL_LABELS[lvl["id"]]
                lvl["label"] = label
                lvl["help"] = help_text
    if fid == "exercise":
        fac["question"] = EXERCISE_QUESTION
        for lvl in fac["levels"]:
            if lvl["id"] in EXERCISE_LEVEL_LABELS:
                label, help_text = EXERCISE_LEVEL_LABELS[lvl["id"]]
                lvl["label"] = label
                lvl["help"] = help_text
    if fid == "alcohol":
        fac["question"] = ALCOHOL_QUESTION
        for lvl in fac["levels"]:
            if lvl["id"] in ALCOHOL_LEVEL_LABELS:
                label, help_text = ALCOHOL_LEVEL_LABELS[lvl["id"]]
                lvl["label"] = label
                lvl["help"] = help_text

    if fid in LEVERS:
        fac["lever"] = LEVERS[fid]

    for sex in ("female", "male"):
        for d in (fac.get("logHR"), fac.get("se")):
            if d and sex in d:
                for lvl_id in list(d[sex].keys()):
                    if lvl_id in drop:
                        del d[sex][lvl_id]

    if "prevalence" in fac:
        kept_level_ids = [lvl["id"] for lvl in fac["levels"]]
        fac["prevalence"] = renormalize_prevalence(kept_level_ids, fac["prevalence"])

    fac["levels"] = fac["levels"] + [dict(NOT_SURE_LEVEL)]
    return fac


def build_factors(nhis_model: dict) -> list:
    return [trim_factor(f) for f in nhis_model["factors"]]


def build_additive(gun: dict) -> list:
    g = copy.deepcopy(gun)
    g["question"] = GUN_QUESTION
    for lvl in g["levels"]:
        if lvl["id"] in GUN_LEVEL_LABELS:
            label, help_text = GUN_LEVEL_LABELS[lvl["id"]]
            lvl["label"] = label
            if help_text:
                lvl["help"] = help_text
    g["levels"] = g["levels"] + [{
        "id": "not_sure", "label": "Not sure",
        "help": "Uses no additional risk (population average by construction).",
    }]
    g["lever"] = GUN_LEVER
    return [g]


def _lin_interp(x, xs, ys):
    """Plain-Python linear interpolation, flat outside [xs[0], xs[-1]] --
    avoids adding numpy as a dependency for this one build step."""
    if x <= xs[0]:
        return ys[0]
    if x >= xs[-1]:
        return ys[-1]
    for i in range(len(xs) - 1):
        if xs[i] <= x <= xs[i + 1]:
            t = (x - xs[i]) / (xs[i + 1] - xs[i])
            return ys[i] + t * (ys[i + 1] - ys[i])
    return ys[-1]


# NCHS NVSR 74-10 Table 1 age groups (cause_shares.json is flat within each);
# age 0 (infants) is separate and excluded from smoothing per Brook's
# instruction ("Keep age 0 as is").
NCHS_AGE_GROUPS = [(1, 4), (5, 9), (10, 14), (15, 19), (20, 24), (25, 34),
                    (35, 44), (45, 54), (55, 64), (65, 74), (75, 84)]


def smooth_cause_shares(share: dict) -> dict:
    """Per Brook, 2026-09-24: the stacked cause-mix chart steps at each NCHS
    age-group boundary (45/55/65/75/85/...) because the source shares are
    flat within each published age group. Interpolate each cause's share
    linearly between age-group midpoints instead (flat beyond the outer
    ones -- the last anchor is age 85 itself, the start of the open-ended
    "85+" group, so ages 85-110 stay exactly as published and only the
    80-85 approach to it is smoothed), then renormalize so every age's
    shares still sum to 1 across causes."""
    anchor_xs = [(lo + hi) / 2 for lo, hi in NCHS_AGE_GROUPS] + [85.0]
    out = {}
    for sex, by_cause in share.items():
        causes = list(by_cause.keys())
        interp = {}
        for cause in causes:
            arr = by_cause[cause]
            anchor_ys = [arr[lo] for lo, hi in NCHS_AGE_GROUPS] + [arr[85]]
            new_arr = [arr[0]] + [_lin_interp(age, anchor_xs, anchor_ys) for age in range(1, MAXAGE + 1)]
            interp[cause] = new_arr
        for age in range(1, MAXAGE + 1):  # age 0 left untouched, not renormalized
            total = sum(interp[c][age] for c in causes)
            if total > 0:
                for c in causes:
                    interp[c][age] = interp[c][age] / total
        out[sex] = interp
    return out


CAUSE_LABELS = {
    "heart": "Heart disease",
    "cancer": "Cancer",
    "stroke": "Stroke",
    "respiratory": "Chronic lower respiratory disease",
    "diabetes": "Diabetes",
    "alzheimers": "Alzheimer's disease",
    "unintentional_injury": "Unintentional injury",
    "suicide_homicide": "Suicide or homicide",
    "other": "Other causes",
}
CAUSE_ORDER = ["heart", "cancer", "stroke", "respiratory", "diabetes",
               "alzheimers", "unintentional_injury", "suicide_homicide", "other"]


def build_causes(cause_shares: dict, nhis_causes: dict) -> dict:
    logHR = copy.deepcopy(nhis_causes["logHR"])
    calibration = copy.deepcopy(nhis_causes["calibration"])

    # suicide_homicide reuses 'other' (UCOD_LEADING can't separate them --
    # both sit in the residual code). See docs/PLAN.md "Cause split".
    logHR["suicide_homicide"] = copy.deepcopy(logHR["other"])
    calibration["suicide_homicide"] = copy.deepcopy(calibration["other"])

    # apply the same user-facing level drops to every cause's logHR
    for cause_id, by_factor in logHR.items():
        for factor_id, drop in DROP_LEVELS.items():
            if factor_id in by_factor:
                for sex in by_factor[factor_id]:
                    for lvl in list(by_factor[factor_id][sex].keys()):
                        if lvl in drop:
                            del by_factor[factor_id][sex][lvl]

    source = (
        f"Shares: {cause_shares['source']} "
        f"Cause-specific hazard ratios: NHIS 1997-2004 linked to the NCHS public-use "
        f"Linked Mortality File (follow-up through 2019-12-31), one mutually-adjusted "
        f"Poisson model per cause per sex on the same person-years as the all-cause "
        f"model (see odds/docs/MODEL.md)."
    )
    return {
        "source": source,
        "list": [{"id": cid, "label": CAUSE_LABELS[cid]} for cid in CAUSE_ORDER],
        "share": smooth_cause_shares(cause_shares["share"]),
        "logHR": logHR,
        "calibration": calibration,
        "additiveCause": {"gun": "suicide_homicide"},
    }


SOURCES = [
    {"id": "nchs_life_tables_2023", "label": "NCHS United States Life Tables, 2023 (NVSR 74-06)",
     "url": "https://ftp.cdc.gov/pub/Health_Statistics/NCHS/Publications/NVSR/74-06/",
     "usedFor": "Baseline single-year death probability (qx) by age and sex"},
    {"id": "nchs_db509_suicide", "label": "NCHS Data Brief No. 509, Suicide Mortality in the United States 2002-2022",
     "url": "https://www.cdc.gov/nchs/data/databriefs/db509.pdf",
     "usedFor": "Suicide rate by age and sex, for the gun-ownership additive factor"},
    {"id": "nvsr74_10_leading_causes", "label": "NVSR 74-10, Deaths: Leading Causes for 2023",
     "url": "https://www.cdc.gov/nchs/data/nvsr/nvsr74/nvsr74-10.pdf",
     "usedFor": "Homicide rate by age/sex for the gun factor; cause-of-death shares by age, sex and cause"},
    {"id": "nvsr74_04_final_deaths_2022", "label": "NVSR 74-04, Deaths: Final Data for 2022",
     "url": "https://www.cdc.gov/nchs/data/nvsr/nvsr74/nvsr74-04.pdf",
     "usedFor": "Fallback homicide rate and cause-of-death shares outside NVSR 74-10's top 10; education death-rate cross-check"},
    {"id": "studdert_2020_suicide", "label": "Studdert et al., NEJM 2020, Handgun Ownership and Suicide in California",
     "url": "https://doi.org/10.1056/NEJMsa1916744",
     "usedFor": "Suicide hazard ratio for handgun owners vs non-owners, by sex"},
    {"id": "studdert_2022_homicide", "label": "Studdert et al., Annals of Internal Medicine 2022, Homicide Deaths Among Adult Cohabitants of Handgun Owners",
     "url": "https://doi.org/10.7326/M21-3762",
     "usedFor": "Homicide hazard ratio proxy for the handgun-owner level"},
    {"id": "anglemyer_2014_metaanalysis", "label": "Anglemyer, Horvath & Rutherford, Annals of Internal Medicine 2014",
     "url": "https://doi.org/10.7326/M13-1301",
     "usedFor": "Cross-check on the household firearm-access suicide/homicide odds ratios"},
    {"id": "pew_2023_gun_owners", "label": "Pew Research Center, Aug 2023, For Most U.S. Gun Owners...",
     "url": "https://www.pewresearch.org/wp-content/uploads/sites/20/2023/08/PP_2023.08.16_gun-owners_REPORT.pdf",
     "usedFor": "Gun ownership prevalence by sex"},
    {"id": "pew_2017_handgun_share", "label": "Pew Research Center 2017, America's Complex Relationship With Guns",
     "url": "https://www.pewresearch.org/social-trends/2017/06/22/americas-complex-relationship-with-guns/",
     "usedFor": "Share of gun owners who own a handgun specifically"},
    {"id": "jha_2013_smoking", "label": "Jha et al., NEJM 2013, 21st-Century Hazards of Smoking and Benefits of Cessation",
     "url": "https://doi.org/10.1056/NEJMsa1211128",
     "usedFor": "Smoking survival benchmark used to validate the fitted model"},
    {"id": "chetty_2016_income", "label": "Chetty et al., JAMA 2016, The Association Between Income and Life Expectancy in the United States",
     "url": "https://doi.org/10.1001/jama.2016.4226",
     "usedFor": "Income-life expectancy benchmark"},
    {"id": "opportunity_insights_table1", "label": "Opportunity Insights Health Inequality Project, Online Data Table 1",
     "url": "https://opportunityinsights.org/wp-content/uploads/2018/04/health_ineq_online_table_1.csv",
     "usedFor": "Life expectancy by household income percentile and sex, benchmark"},
    {"id": "census_hinc06_2023", "label": "U.S. Census Bureau, CPS ASEC 2024, Table HINC-06",
     "url": "https://www2.census.gov/programs-surveys/cps/tables/hinc-06/2024/hinc06.xlsx",
     "usedFor": "Household income percentile matching the $150k threshold"},
    {"id": "case_deaton_2021_pnas", "label": "Case & Deaton, PNAS 2021, Life expectancy in adulthood is falling for those without a BA degree",
     "url": "https://doi.org/10.1073/pnas.2024777118",
     "usedFor": "Education-mortality gap benchmark (qualitative)"},
    {"id": "case_deaton_2023_brookings", "label": "Case & Deaton, Brookings Papers on Economic Activity, Fall 2023 (unembargoed draft)",
     "url": "https://www.brookings.edu/wp-content/uploads/2023/09/1_Case-Deaton_unembargoed.pdf",
     "usedFor": "Education-mortality gap benchmark, by sex"},
    {"id": "nhis_public_use", "label": "NHIS public-use survey data, 1997-2004 (sample adult, person, family files)",
     "url": "https://ftp.cdc.gov/pub/Health_Statistics/NCHS/Datasets/NHIS/",
     "usedFor": "Smoking, education, household income, BMI, exercise and alcohol microdata for the mutually adjusted hazard model"},
    {"id": "nchs_linked_mortality_files", "label": "NCHS public-use Linked Mortality Files (NHIS-LMF)",
     "url": "https://ftp.cdc.gov/pub/Health_Statistics/NCHS/datalinkage/linked_mortality/",
     "usedFor": "Vital status and cause of death linked to NHIS respondents, follow-up through 2019-12-31"},
    {"id": "nhis_2024_adult", "label": "NHIS 2024 public-use adult file",
     "url": "https://ftp.cdc.gov/pub/Health_Statistics/NCHS/Datasets/NHIS/2024/adult24csv.zip",
     "usedFor": "Calibration and prevalence: population composition by factor level (all 6 factors, incl. exercise/alcohol), sex and age"},
    {"id": "zhao_2020_bmj_activity", "label": "Zhao et al., BMJ 2020, Recommended physical activity and all cause and cause specific mortality in US adults",
     "url": "https://doi.org/10.1136/bmj.m2031",
     "usedFor": "Physical activity benchmark: aerobic + muscle-strengthening vs neither"},
    {"id": "zhao_2023_jamanetworkopen_alcohol", "label": "Zhao J et al., JAMA Network Open 2023, Association Between Daily Alcohol Intake and Risk of All-Cause Mortality: A Systematic Review and Meta-analyses",
     "url": "https://doi.org/10.1001/jamanetworkopen.2023.6185",
     "usedFor": "Alcohol benchmark: low-volume/occasional drinkers vs lifetime abstainers, and heavy-drinking risk"},
]

META_NOTES = [
    "Associations, not causal effects. Factor hazard ratios are from a mutually adjusted model (each factor controls for the other three plus age and calendar year) but residual and unmeasured confounding remain.",
    "The mutually adjusted hazard model (smoking, education, income, BMI, exercise, alcohol) is fit unweighted on NHIS 1997-2004 linked to the NCHS Linked Mortality File, follow-up through 2019-12-31 -- no COVID-era mortality is in that follow-up window.",
    "Household income uses ratio of family income to the poverty threshold as a proxy (NHIS doesn't ask income in dollars); 'missing' income responses were kept as their own modeled category during fitting but are not offered as a user choice.",
    "Gun ownership is modeled as an additive, cause-specific excess hazard on suicide and homicide only -- not a multiplier on all-cause mortality -- because no all-cause mortality cohort with gun-ownership data exists publicly. The homicide hazard ratio is from cohabitants of handgun owners, not owners themselves (the source study excluded owners).",
    "Race is not a model input and is not adjusted for, so factor hazard ratios may partly reflect racial disparities correlated with education, income, or smoking.",
    "'Not sure' on any factor uses that factor's population-average relative risk for your age and sex (a prevalence-weighted mixture over the real levels), not a neutral/zero effect.",
    "Suicide and homicide aren't broken out separately in the NHIS-LMF cause-of-death coding, so the suicide_homicide cause reuses the 'other' cause's hazard ratios and calibration; its population share comes from NCHS cause-of-death tables instead.",
    "Alcohol: our fitted hazard ratios show moderate drinkers with somewhat lower mortality than lifetime abstainers (a 'J-curve'). A large bias-adjusted meta-analysis (Zhao J et al., JAMA Network Open 2023) found no significant protective association for low-volume or occasional drinking once former-drinker bias and other study-quality issues are controlled for -- so this pattern most likely reflects residual confounding (moderate drinkers tend to differ from abstainers in unmeasured ways, e.g. social engagement, health-seeking behavior) rather than a true benefit of drinking. Treat the moderate-drinking hazard ratio as associational, not a reason to start or continue drinking.",
    "Exercise: people who meet both the aerobic and strength guidelines have about 30% lower mortality than inactive people in our model (Zhao et al., BMJ 2020, found about 40% on NHIS data through 2015). Part of this gap is reverse causation: people who are already sick exercise less, and exercise is measured once, at the interview. The years shown for 'exercise more' are likely an upper bound on what starting to exercise would add.",
]


def round_sig(x, sig):
    """Round to `sig` significant digits (not decimal places)."""
    if x is None or not isinstance(x, (int, float)):
        return x
    if x == 0 or not math.isfinite(x):
        return x
    digits = sig - int(math.floor(math.log10(abs(x)))) - 1
    return round(x, digits)


def round_dec(x, dec):
    if x is None or not isinstance(x, (int, float)):
        return x
    return round(x, dec)


def round_nested(node, fn):
    """Recurse through dicts/lists, applying fn to every numeric leaf found
    inside a list of numbers (a 'levelId -> [band or age values]' array).
    Lists of dicts (e.g. `levels`) and non-numeric values pass through."""
    if isinstance(node, dict):
        return {k: round_nested(v, fn) for k, v in node.items()}
    if isinstance(node, list):
        if node and all(isinstance(v, (int, float)) or v is None for v in node):
            return [fn(v) for v in node]
        return [round_nested(v, fn) for v in node]
    return node


def apply_rounding(model: dict):
    """Shrink the bundled JSON: logHR/se to 4 decimals; prevalence,
    calibration, notSureCorrection, cause shares to 5 significant digits;
    qx and additive deltas to 6 significant digits. Per Brook, 2026-09-24."""
    for fac in model["factors"]:
        if "logHR" in fac:
            fac["logHR"] = round_nested(fac["logHR"], lambda v: round_dec(v, 4))
        if "se" in fac:
            fac["se"] = round_nested(fac["se"], lambda v: round_dec(v, 4))
        if "prevalence" in fac:
            fac["prevalence"] = round_nested(fac["prevalence"], lambda v: round_sig(v, 5))

    model["calibration"] = round_nested(model["calibration"], lambda v: round_sig(v, 5))
    model["notSureCorrection"] = round_nested(model["notSureCorrection"], lambda v: round_sig(v, 5))

    model["baseline"]["qx"] = round_nested(model["baseline"]["qx"], lambda v: round_sig(v, 6))

    for add in model["additive"]:
        if "delta" in add:
            add["delta"] = round_nested(add["delta"], lambda v: round_sig(v, 6))

    model["causes"]["share"] = round_nested(model["causes"]["share"], lambda v: round_sig(v, 5))
    model["causes"]["logHR"] = round_nested(model["causes"]["logHR"], lambda v: round_dec(v, 4))
    model["causes"]["calibration"] = round_nested(model["causes"]["calibration"], lambda v: round_sig(v, 5))
    return model


def _raw_factor_logHR(factor: dict, sex: str, level_id: str, age: float) -> float:
    if level_id == factor["reference"]:
        return 0.0
    arr = factor["logHR"][sex].get(level_id)
    if not arr or any(v is None for v in arr):
        return 0.0
    return _lin_interp(age, factor["anchorAges"], arr)


def _not_sure_logHR(factor: dict, sex: str, age: float) -> float:
    prev = factor.get("prevalence", {}).get(sex, {})
    if not prev:
        return 0.0
    num, den = 0.0, 0.0
    for lvl in factor["levels"]:
        lid = lvl["id"]
        if lid == "not_sure" or lid not in prev:
            continue
        arr = prev[lid]
        i = max(0, min(round(age), len(arr) - 1))
        p = arr[i]
        if p <= 0:
            continue
        num += p * math.exp(_raw_factor_logHR(factor, sex, lid, age))
        den += p
    return math.log(num / den) if den > 0 else 0.0


def compute_survival_25_to_80(model: dict, sex: str, smoking_level: str) -> float:
    """Replicates engine.ts's h(a)=-ln(1-qx), h_profile=h*RR/calibration,
    q_profile=1-exp(-h_profile), survival=prod(1-q) -- for a profile with a
    fixed smoking level and every other multiplicative factor "Not sure"
    (population average), no additive (gun) selection. Used to recompute the
    Jha et al. 2013 validation numbers from the actual assembled model
    rather than trusting an earlier by-hand engine run. Pre-rounding values
    are used (this runs before apply_rounding in main())."""
    factors_by_id = {f["id"]: f for f in model["factors"]}
    smoking = factors_by_id["smoking"]
    other_ids = sorted(fid for fid in factors_by_id if fid != "smoking")
    correction_key = "+".join(other_ids)
    corr_arr = model["notSureCorrection"][sex].get(correction_key)

    qx = model["baseline"]["qx"][sex]
    calibration = model["calibration"][sex]

    survival = 1.0
    for a in range(25, 80):
        logHR = _raw_factor_logHR(smoking, sex, smoking_level, a)
        for fid in other_ids:
            logHR += _not_sure_logHR(factors_by_id[fid], sex, a)
        rr = math.exp(logHR)
        if corr_arr is not None:
            rr *= corr_arr[a]
        h = -math.log(max(1e-12, 1 - min(qx[a], 1 - 1e-12)))
        h_profile = h * rr / calibration[a]
        q_profile = 1 - math.exp(-h_profile)
        survival *= (1 - q_profile)
    return survival


def validate(model: dict):
    errors = []

    for sex in ("female", "male"):
        n = len(model["baseline"]["qx"][sex])
        if n != MAXAGE + 1:
            errors.append(f"baseline.qx.{sex} length {n} != {MAXAGE + 1}")
        if model["baseline"]["qx"][sex][MAXAGE] != 1.0:
            errors.append(f"baseline.qx.{sex}[{MAXAGE}] != 1.0")

    for sex in ("female", "male"):
        shares_by_cause = model["causes"]["share"][sex]
        n_ages = len(next(iter(shares_by_cause.values())))
        for age in range(n_ages):
            total = sum(shares_by_cause[c][age] for c in shares_by_cause)
            if abs(total - 1.0) > 1e-4:
                errors.append(f"causes.share.{sex} age {age} sums to {total:.6f}, not 1")

    for fac in model["factors"]:
        for sex in ("female", "male"):
            prev = fac.get("prevalence", {}).get(sex, {})
            if not prev:
                continue
            n_ages = len(next(iter(prev.values())))
            for age in range(n_ages):
                total = sum(prev[lvl][age] for lvl in prev)
                if abs(total - 1.0) > 1e-4:
                    errors.append(f"factor {fac['id']} prevalence.{sex} age {age} sums to {total:.6f}, not 1")

    def walk(node, path):
        if isinstance(node, dict):
            for k, v in node.items():
                walk(v, f"{path}.{k}")
        elif isinstance(node, list):
            for i, v in enumerate(node):
                walk(v, f"{path}[{i}]")
        elif isinstance(node, float):
            if math.isnan(node) or math.isinf(node):
                errors.append(f"non-finite value at {path}: {node}")

    walk(model, "model")
    return errors


def main():
    baseline_qx = load("baseline_qx.json")
    nhis_model = load("nhis_model.json")
    gun_additive = load("gun_additive.json")
    cause_shares = load("cause_shares.json")
    nhis_causes = load("nhis_causes.json")
    benchmarks = load("benchmarks.json")

    model = {
        "maxAge": MAXAGE,
        "baseline": {
            "source": baseline_qx["source"],
            "qx": baseline_qx["qx"],
        },
        "factors": build_factors(nhis_model),
        "calibration": nhis_model["calibration"],
        "notSureCorrection": nhis_model["notSureCorrection"],
        "additive": build_additive(gun_additive),
        "causes": build_causes(cause_shares, nhis_causes),
        "benchmarks": benchmarks,
    }

    # Recomputed (not trusted from an earlier by-hand engine run) directly
    # from the assembled model, before rounding.
    surv = {}
    for sex in ("female", "male"):
        surv[(sex, "never")] = compute_survival_25_to_80(model, sex, "never")
        surv[(sex, "current")] = compute_survival_25_to_80(model, sex, "current")
    validation_line = (
        "Survival 25->80, never vs current smoker: model "
        f"{surv[('female','never')]*100:.0f}%/{surv[('female','current')]*100:.0f}% (women), "
        f"{surv[('male','never')]*100:.0f}%/{surv[('male','current')]*100:.0f}% (men); "
        "Jha et al. 2013: 70%/38%, 61%/26%"
    )
    print(f"Recomputed validation: {validation_line}")

    fit = nhis_model.get("fit", {})
    n_people = fit.get("female", {}).get("n_people", 0) + fit.get("male", {}).get("n_people", 0)
    deaths = fit.get("female", {}).get("deaths_people", 0) + fit.get("male", {}).get("deaths_people", 0)
    sample_line = f"NHIS 1997-2004 sample adults (N={n_people:,}) linked to death records through 2019 ({deaths:,} deaths)"

    model["meta"] = {
        "version": "1.0.0",
        "generated": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "mock": False,
        "notes": META_NOTES + [sample_line, validation_line],
        "sources": SOURCES,
    }
    # meta first for readability, matching the OddsModel field order
    model = {"meta": model["meta"], **{k: v for k, v in model.items() if k != "meta"}}

    errors = validate(model)
    if errors:
        print(f"VALIDATION FAILED, pre-rounding ({len(errors)} issues):")
        for e in errors[:50]:
            print(f"  - {e}")
        if len(errors) > 50:
            print(f"  ... and {len(errors) - 50} more")
        sys.exit(1)

    model = apply_rounding(model)

    errors = validate(model)
    if errors:
        print(f"VALIDATION FAILED, post-rounding ({len(errors)} issues):")
        for e in errors[:50]:
            print(f"  - {e}")
        if len(errors) > 50:
            print(f"  ... and {len(errors) - 50} more")
        sys.exit(1)

    os.makedirs(os.path.dirname(DEST), exist_ok=True)
    with open(DEST, "w") as f:
        json.dump(model, f, indent=2)

    print("VALIDATION PASSED (pre- and post-rounding)")
    print(f"Wrote {DEST}")
    print(f"  factors: {[f['id'] for f in model['factors']]}")
    for fac in model["factors"]:
        print(f"    {fac['id']}: levels={[l['id'] for l in fac['levels']]}")
    print(f"  additive: {[a['id'] for a in model['additive']]}")
    print(f"  causes.list: {[c['id'] for c in model['causes']['list']]}")
    print(f"  benchmarks: {len(model['benchmarks'])} entries")
    print(f"  meta.sources: {len(model['meta']['sources'])} entries")
    size_kb = os.path.getsize(DEST) / 1024
    print(f"  file size: {size_kb:.0f} KB")


if __name__ == "__main__":
    main()
