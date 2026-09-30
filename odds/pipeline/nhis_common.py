"""
Shared helpers for the NHIS-LMF pipeline (nhis_02_build.py, nhis_03_fit.py,
nhis_04_calibrate.py, nhis_05_causes.py). Not a standalone script -- imported
by the others, which run via `uv run` from this same directory (script dir
is on sys.path automatically).
"""
import re
import os

import pandas as pd

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, "raw", "nhis")
LAYOUTS = os.path.join(RAW, "layouts")
WORK = os.path.join(HERE, "work")
OUT = os.path.join(HERE, "out")

FIT_YEARS = [1997, 1998, 1999, 2000, 2001, 2002, 2003, 2004]

# --------------------------------------------------------------------------
# SAS fixed-width layout parsing
# --------------------------------------------------------------------------
# NCHS SAS read-in programs list column positions once, inside the real
# "INPUT ... ;" block (as opposed to the preceding LENGTH/ATTRIB block, which
# only lists byte widths with no dashes, or the trailing LABEL/FORMAT/VALUE
# blocks). We isolate that block, then regex each wanted variable's
# "NAME [$] start - end [.decimals]" out of it.


def _input_block(sas_text: str) -> str:
    """Return the substring of the SAS program between the real INPUT
    statement (the one with column positions) and the next LABEL block."""
    # The real column-position INPUT block is preceded by a comment like
    # "* INPUT ALL VARIABLES;" or similar and followed by "LABEL". There can
    # be an earlier, unrelated use of the word INPUT in comments, so take the
    # LAST "INPUT" that appears on its own before a LABEL section.
    label_positions = [m.start() for m in re.finditer(r"\n\s*LABEL\s*\n", sas_text)]
    if not label_positions:
        # fall back: some years spell it just "LABEL" without guaranteed
        # newline padding
        label_positions = [m.start() for m in re.finditer(r"\bLABEL\b", sas_text)]
    input_positions = [m.start() for m in re.finditer(r"\n\s*INPUT\s*\n", sas_text)]
    if not input_positions:
        input_positions = [m.start() for m in re.finditer(r"\bINPUT\b", sas_text)]
    if not input_positions or not label_positions:
        return sas_text  # fall back to whole file (regex below is still safe)
    start = input_positions[-1]
    # first LABEL after that start
    later_labels = [p for p in label_positions if p > start]
    end = later_labels[0] if later_labels else len(sas_text)
    return sas_text[start:end]


def parse_sas_colspecs(sas_path: str, varnames: list[str]) -> dict[str, tuple[int, int, int]]:
    """Return {varname: (start_1based, end_1based, decimals)} parsed from a
    NCHS SAS read-in program's INPUT block. decimals=0 if not an implied-
    decimal numeric field."""
    with open(sas_path, "r", encoding="latin1") as f:
        text = f.read()
    block = _input_block(text)
    out = {}
    for var in varnames:
        pat = re.compile(
            rf"\b{re.escape(var)}\b\s*\$?\s*(\d+)\s*-\s*(\d+)(?:\s*\.(\d+))?"
        )
        m = pat.search(block)
        if not m:
            continue
        start, end = int(m.group(1)), int(m.group(2))
        dec = int(m.group(3)) if m.group(3) else 0
        out[var] = (start, end, dec)
    return out


def read_fwf_vars(dat_path: str, colspec: dict[str, tuple[int, int, int]],
                   string_vars: set[str] | None = None) -> pd.DataFrame:
    """Read selected fixed-width columns from an NCHS ASCII .dat file."""
    string_vars = string_vars or set()
    names = list(colspec.keys())
    specs = [(colspec[v][0] - 1, colspec[v][1]) for v in names]
    df = pd.read_fwf(dat_path, colspecs=specs, names=names, dtype=str, encoding="latin1")
    for v in names:
        dec = colspec[v][2]
        if v in string_vars:
            continue
        raw = pd.to_numeric(df[v].str.strip(), errors="coerce")
        if dec:
            raw = raw / (10 ** dec)
        df[v] = raw
    return df


# --------------------------------------------------------------------------
# LMF (linked mortality file) fixed layout -- identical across NHIS years,
# from SAS_ReadInProgramAllSurveys.sas (NHIS section), LRECL=61.
# --------------------------------------------------------------------------
LMF_COLSPEC = {
    "PUBLICID": (1, 14, 0),
    "ELIGSTAT": (15, 15, 0),
    "MORTSTAT": (16, 16, 0),
    "UCOD_LEADING": (17, 19, 0),
    "DIABETES": (20, 20, 0),
    "HYPERTEN": (21, 21, 0),
    "DODQTR": (22, 22, 0),
    "DODYEAR": (23, 26, 0),
    "WGT_NEW": (27, 34, 0),
    "SA_WGT_NEW": (35, 42, 0),
}
LMF_STRING_VARS = {"PUBLICID", "UCOD_LEADING"}


def read_lmf(dat_path: str) -> pd.DataFrame:
    return read_fwf_vars(dat_path, LMF_COLSPEC, string_vars=LMF_STRING_VARS)


# --------------------------------------------------------------------------
# Coding groups, stable across NHIS 1997-2004 (verified against per-year
# PROC FORMAT blocks in the layout .sas files -- see odds/docs/MODEL.md).
# --------------------------------------------------------------------------

def educ_level(code):
    """EDUC (1997-2003) / EDUC1 (2004+) -> education factor level id."""
    if pd.isna(code):
        return None
    c = int(code)
    if 0 <= c <= 12:
        return "less_than_hs"
    if 13 <= c <= 14:
        return "hs_ged"
    if 15 <= c <= 17:
        return "some_college"
    if 18 <= c <= 21:
        return "ba_plus"
    return None  # 96/97/98/99 -> missing, dropped


def income_level(code):
    """RAT_CAT -> income factor level id. Missing kept as its own level."""
    if pd.isna(code):
        return "missing"
    c = int(code)
    if 1 <= c <= 7:
        return "lt2"
    if 8 <= c <= 13:
        return "p2to5"
    if c == 14:
        return "ge5"
    return "missing"  # 96 undefinable, 99 unknown


def smoking_level(smkstat2, smkqty):
    """SMKSTAT2 (+SMKQTY years-since-quit for formers) -> smoking level id."""
    if pd.isna(smkstat2):
        return None
    s = int(smkstat2)
    if s == 4:
        return "never"
    if s in (1, 2):
        return "current"
    if s == 3:
        if pd.isna(smkqty):
            return "former_unknown"
        q = smkqty
        if q < 10:
            return "former_lt10"
        if q < 20:
            return "former_10to19"
        return "former_20plus"
    return None  # 5, 9 -> unknown ever-smoked, dropped


def bmi_level(bmi):
    """Continuous BMI (2 implied decimals already applied) -> level id."""
    if pd.isna(bmi) or bmi <= 12 or bmi > 70:
        return "missing"
    if bmi < 18.5:
        return "underweight"
    if bmi < 25:
        return "normal"
    if bmi < 30:
        return "overweight"
    if bmi < 35:
        return "obese1"
    return "obese2"


def _activity_freq(raw, never_codes=(0, 95, 96)):
    """VIGFREQW/MODFREQW/STRFREQW (1997-2004 samadult coding) -> times/week,
    with 0 / 'never' / 'unable to do this activity' all mapped to 0 (no
    activity of that type), and refused/NA/don't-know (97/98/99) -> None
    (unresolvable)."""
    if pd.isna(raw):
        return None
    c = int(raw)
    if c in never_codes:
        return 0.0
    if 1 <= c <= 28:
        return float(c)
    return None


def _activity_minutes(raw):
    """VIGMIN/MODMIN (1997-2004): valid session-length minutes, or None for
    refused/NA/don't-know (997/998/999) or blank."""
    if pd.isna(raw):
        return None
    c = int(raw)
    if c >= 900:
        return None
    return float(c)


def exercise_level(mod_freq_raw, mod_min_raw, vig_freq_raw, vig_min_raw, str_freq_raw,
                    never_codes=(0, 95, 96)):
    """Weekly moderate-equivalent minutes = moderate freq/wk * minutes + 2 *
    vigorous freq/wk * minutes (CDC/HHS guideline convention: 1 vigorous
    minute counts as 2 moderate-equivalent minutes). Strength training
    counted when its own weekly frequency is >=2. Any unresolvable
    component (refused/NA/don't-know, or a positive frequency whose session
    length is unresolvable) sends the whole factor to 'missing' rather than
    guessing -- per Brook, 2026-09-24.

    never_codes: which raw frequency codes mean "0 times/week" for that
    activity. Default (0, 95, 96) is the 1997-2004 samadult scheme ('less
    than once per week', 'never', 'unable to do this activity'). The 2024
    NHIS redesign (calibration source) uses (0, 94, 96) instead -- 95 means
    'extreme value' there, an unresolved top-coded outlier, not zero."""
    mf = _activity_freq(mod_freq_raw, never_codes)
    vf = _activity_freq(vig_freq_raw, never_codes)
    sf = _activity_freq(str_freq_raw, never_codes)
    if mf is None or vf is None or sf is None:
        return "missing"

    mod_weekly_min = 0.0
    if mf > 0:
        mm = _activity_minutes(mod_min_raw)
        if mm is None:
            return "missing"
        mod_weekly_min = mf * mm

    vig_weekly_min = 0.0
    if vf > 0:
        vm = _activity_minutes(vig_min_raw)
        if vm is None:
            return "missing"
        vig_weekly_min = vf * vm

    weekly_equiv = mod_weekly_min + 2 * vig_weekly_min
    strength_2plus = sf >= 2

    if weekly_equiv <= 0:
        return "inactive"
    if weekly_equiv < 150:
        return "some"
    return "aerobic_strength" if strength_2plus else "aerobic"


def _alcohol_weekly_freq(wk_raw, mo_raw, yr_raw):
    """Prefer ALC12MWK (days/week, 0-7), fall back to ALC12MMO (days/month,
    /30.44) then ALC12MYR (days/year, /365.25) when the weekly field isn't
    populated (NHIS asks in whichever unit fits the respondent's pattern,
    so only one of the three is usually usable) -- gives one consistent
    weekly drinking-days figure across all 8 fitting years, including 2004,
    which doesn't have ALC12MMO at all."""
    if not pd.isna(wk_raw):
        c = int(wk_raw)
        if 0 <= c <= 7:
            return float(c)
        if c == 95:
            return 0.0
    if mo_raw is not None and not pd.isna(mo_raw):
        c = int(mo_raw)
        if 0 <= c <= 30:
            return c * 7.0 / 30.44
        if c == 95:
            return 0.0
    if not pd.isna(yr_raw):
        c = int(yr_raw)
        if 0 <= c <= 365:
            return c * 7.0 / 365.25
        if c == 95:
            return 0.0
    return None


def alcohol_level(sex, alcstat_raw, wk_raw, mo_raw, yr_raw, amt_raw):
    """ALCSTAT1 (1997-2003) / ALCSTAT (2004): 1=lifetime abstainer (never),
    2=former drinker, 3=current drinker, 9=unknown -> 'missing'. For current
    drinkers, weekly drinks = weekly drinking-days (see
    _alcohol_weekly_freq) * average drinks per drinking day (ALCAMT);
    classified against NHIS/NIAAA-style thresholds (light: <=3/wk both
    sexes; moderate: up to 14/wk men or 7/wk women; heavy: above that) --
    computed from raw quantity/frequency rather than a pre-built recode
    (NHIS's own finer 7-8 category alcohol recode, ALC7STAT, only exists
    for survey years 2001-2003) so the classification is consistent across
    all 8 fitting years. Any current drinker whose weekly volume can't be
    resolved (refused/NA/don't-know frequency or amount) -> 'missing'."""
    if pd.isna(alcstat_raw):
        return "missing"
    s = int(alcstat_raw)
    if s == 1:
        return "never"
    if s == 2:
        return "former"
    if s == 9:
        return "missing"
    if s != 3:
        return "missing"

    freq = _alcohol_weekly_freq(wk_raw, mo_raw, yr_raw)
    amt = None
    if not pd.isna(amt_raw):
        c = int(amt_raw)
        if 1 <= c <= 95:
            amt = min(c, 95)
    if freq is None or amt is None:
        return "missing"

    weekly = freq * amt
    if weekly <= 3:
        return "light"
    threshold = 14 if sex == "male" else 7
    if weekly <= threshold:
        return "moderate"
    return "heavy"


UCOD_TO_CAUSE = {
    "001": "heart",
    "002": "cancer",
    "003": "respiratory",
    "004": "unintentional_injury",
    "005": "stroke",
    "006": "alzheimers",
    "007": "diabetes",
    "008": "other",
    "009": "other",
    "010": "other",
}

CAUSES = [
    {"id": "heart", "label": "Heart disease"},
    {"id": "cancer", "label": "Cancer"},
    {"id": "respiratory", "label": "Chronic lower respiratory disease"},
    {"id": "unintentional_injury", "label": "Unintentional injury"},
    {"id": "stroke", "label": "Stroke"},
    {"id": "alzheimers", "label": "Alzheimer's disease"},
    {"id": "diabetes", "label": "Diabetes"},
    {"id": "other", "label": "Other causes"},
]

AGE_BANDS = [25, 65, 80]


def age_band_index(attained_age):
    """3 bands: [25,65), [65,80), [80,+)."""
    import numpy as np
    a = np.asarray(attained_age)
    idx = np.zeros_like(a, dtype=int)
    idx[(a >= 65) & (a < 80)] = 1
    idx[a >= 80] = 2
    return idx


def interp_logHR(age, anchor_ages, logHR_values):
    """Linear interpolation of a 3-point (anchorAges[i], logHR[i]) curve at
    a continuous `age`, flat before the first anchor and after the last
    (numpy's default extrapolation behavior). Returns None if any of the 3
    values is None (level not observed / not fit -- caller should treat as
    unavailable, same as the old step-function lookup did). Per Brook,
    2026-09-24 (PLAN.md Factor.anchorAges)."""
    import numpy as np
    if logHR_values is None or any(v is None for v in logHR_values):
        return None
    return float(np.interp(age, anchor_ages, logHR_values))


FACTOR_LEVELS = {
    "smoking": ["never", "current", "former_lt10", "former_10to19", "former_20plus", "former_unknown"],
    "education": ["less_than_hs", "hs_ged", "some_college", "ba_plus"],
    "income": ["lt2", "p2to5", "ge5", "missing"],
    "bmi": ["normal", "underweight", "overweight", "obese1", "obese2", "missing"],
    "exercise": ["inactive", "some", "aerobic", "aerobic_strength", "missing"],
    "alcohol": ["never", "former", "light", "moderate", "heavy", "missing"],
}
FACTOR_REFERENCE = {
    "smoking": "never",
    "education": "hs_ged",
    "income": "lt2",
    "bmi": "normal",
    "exercise": "inactive",
    "alcohol": "never",
}
ALL_FACTOR_IDS = ["smoking", "education", "income", "bmi", "exercise", "alcohol"]
