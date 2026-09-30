# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""
Download raw NHIS survey files, NHIS-LMF linked mortality files, SAS layout
programs, and the most recent NHIS adult CSV (for calibration) from
ftp.cdc.gov / www.cdc.gov. No account, no agreement click-through -- all
files are public-use.

Usage:
    uv run nhis_01_download.py

Writes into odds/pipeline/raw/nhis/{year}/... and
odds/pipeline/raw/nhis/layouts/{year}/...
"""
import urllib.request
import os

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, "raw", "nhis")
LAYOUTS = os.path.join(RAW, "layouts")

UA = {"User-Agent": "Mozilla/5.0 (research download; odds-pipeline)"}

# Survey years used for the mortality-linked model fit.
FIT_YEARS = [1997, 1998, 1999, 2000, 2001, 2002, 2003, 2004]

# Most recent NHIS with public LMF follow-up (through 2019-12-31) -- checked
# 2026-09-24 against https://ftp.cdc.gov/pub/Health_Statistics/NCHS/datalinkage/linked_mortality/
# No newer public-use NHIS-LMF follow-up exists (archived_files/ holds only
# an older 2010-vintage readme, not a newer release).
LMF_FOLLOWUP = "2019"

# Year used for calibration prevalence (most recent NHIS redesign CSV).
CALIB_YEAR = 2023


def fetch(url: str, dest: str, min_bytes: int = 200):
    if os.path.exists(dest) and os.path.getsize(dest) > min_bytes:
        print(f"  [skip] {os.path.basename(dest)} already present ({os.path.getsize(dest)} bytes)")
        return
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    req = urllib.request.Request(url, headers=UA)
    try:
        with urllib.request.urlopen(req, timeout=120) as r, open(dest, "wb") as f:
            f.write(r.read())
        size = os.path.getsize(dest)
        if size < min_bytes:
            print(f"  [WARN] {url} -> {dest} is only {size} bytes (likely 404/error page)")
        else:
            print(f"  [ok]   {url} -> {dest} ({size} bytes)")
    except Exception as e:
        print(f"  [FAIL] {url}: {e}")


# Per-year dataset URLs. NCHS reorganized the FTP layout starting with 2004
# (subdirectories instead of flat .zip names), and 2003 samadult is a bare
# .DAT (not zipped). Verified against live directory listings 2026-09-24.
DATASET_URLS = {
    1997: {"samadult": "Datasets/NHIS/1997/samadult.zip"},
    1998: {"samadult": "Datasets/NHIS/1998/samadult.zip"},
    1999: {"samadult": "Datasets/NHIS/1999/samadult.zip"},
    2000: {"samadult": "Datasets/NHIS/2000/samadult.zip"},
    2001: {"samadult": "Datasets/NHIS/2001/samadult.zip"},
    2002: {"samadult": "Datasets/NHIS/2002/samadult.zip"},
    2003: {"samadult_dat": "Datasets/NHIS/2003/samadult/SAMADULT.DAT"},
    2004: {
        "samadult": "Datasets/NHIS/2004/sampleadult/samadult.zip",
        "personsx": "Datasets/NHIS/2004/person/personsx.zip",
        "familyxx": "Datasets/NHIS/2004/familyfile/familyxx.zip",
    },
}

LAYOUT_URLS = {
    1997: {"samadult": "Program_Code/NHIS/1997/samadult.sas"},
    1998: {"samadult": "Program_Code/NHIS/1998/samadult.sas"},
    1999: {"samadult": "Program_Code/NHIS/1999/samadult.sas"},
    2000: {"samadult": "Program_Code/NHIS/2000/samadult.sas"},
    2001: {"samadult": "Program_Code/NHIS/2001/samadult.sas"},
    2002: {"samadult": "Program_Code/NHIS/2002/samadult.sas"},
    2003: {"samadult": "Program_Code/NHIS/2003/samadult.sas"},
    2004: {
        "samadult": "Program_Code/NHIS/2004/sampleadult/samadult.sas",
        "personsx": "Program_Code/NHIS/2004/person/personsx.sas",
        "familyxx": "Program_Code/NHIS/2004/familyfile/familyxx.sas",
    },
}

BASE = "https://ftp.cdc.gov/pub/Health_Statistics/NCHS/"


def main():
    print("== LMF (linked mortality files), 1997-2004 ==")
    for y in FIT_YEARS:
        url = f"{BASE}datalinkage/linked_mortality/NHIS_{y}_MORT_{LMF_FOLLOWUP}_PUBLIC.dat"
        dest = os.path.join(RAW, str(y), f"NHIS_{y}_MORT_{LMF_FOLLOWUP}_PUBLIC.dat")
        fetch(url, dest, min_bytes=10000)

    print("== NHIS survey files, 1997-2004 ==")
    for y in FIT_YEARS:
        for name, rel in DATASET_URLS[y].items():
            url = BASE + rel
            fname = rel.split("/")[-1]
            dest = os.path.join(RAW, str(y), fname)
            fetch(url, dest, min_bytes=10000)

    print("== SAS layout programs ==")
    for y in FIT_YEARS:
        for name, rel in LAYOUT_URLS[y].items():
            url = BASE + rel
            dest = os.path.join(LAYOUTS, str(y), f"{name}.sas")
            fetch(url, dest, min_bytes=5000)

    print(f"== Calibration source: NHIS {CALIB_YEAR} adult CSV ==")
    url = BASE + f"Datasets/NHIS/{CALIB_YEAR}/adult{str(CALIB_YEAR)[2:]}csv.zip"
    dest = os.path.join(RAW, str(CALIB_YEAR), f"adult{str(CALIB_YEAR)[2:]}csv.zip")
    fetch(url, dest, min_bytes=100000)
    url = BASE + f"Program_Code/NHIS/{CALIB_YEAR}/adult.sas"
    dest = os.path.join(LAYOUTS, str(CALIB_YEAR), "adult.sas")
    fetch(url, dest, min_bytes=5000)

    print("Done. Unzip step happens in nhis_02_build.py.")


if __name__ == "__main__":
    main()
