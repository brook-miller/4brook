# /// script
# requires-python = ">=3.11"
# dependencies = ["openpyxl"]
# ///
"""
Build out/benchmarks.json - published numbers the final model should roughly
reproduce. Every value is transcribed from a specific abstract, table, or
page of a named publication (see docs/SOURCES.md for the full citation
table). Where a number was only available from an abstract (not the full
paywalled text), or from a downstream/derived calculation, that is flagged
in the "source" string.
"""
import csv
import json

OUT = "out/benchmarks.json"


def load_oi_table1():
    """Life expectancy at 40 by income percentile x sex, Opportunity Insights
    Online Data Table 1 (Chetty et al. 2016 JAMA), pooling 2001-2014."""
    rows = {}
    with open("raw/published/opportunityinsights_table1.csv") as f:
        for r in csv.DictReader(f):
            gnd = "male" if r["gnd"] == "M" else "female"
            rows[(gnd, int(r["pctile"]))] = {
                "le_agg": float(r["le_agg"]),
                "hh_inc_age40": float(r["hh_inc_age40"]),
            }
    return rows


def build():
    oi = load_oi_table1()
    oi_src = ("Opportunity Insights, Health Inequality Project, Online Data "
              "Table 1 (\"National life expectancy estimates (pooling "
              "2001-14) for men and women, by income percentile\"), "
              "underlying Chetty et al. JAMA 2016; "
              "https://opportunityinsights.org/wp-content/uploads/2018/04/"
              "health_ineq_online_table_1.csv. hh_inc_age40 dollar-year is "
              "not documented beyond \"pooling 2001-14\" in the table "
              "readme - treat as approximate, not inflation-adjusted to "
              "today.")

    benchmarks = []

    def add(id_, description, value, source):
        benchmarks.append({"id": id_, "description": description, "value": value, "source": source})

    # --- Smoking: Jha et al., NEJM 2013 (PMID 23343063) ---
    jha_src = ("Jha P et al. \"21st-Century Hazards of Smoking and Benefits "
               "of Cessation in the United States.\" N Engl J Med. 2013 Jan "
               "24;368(4):341-50. doi:10.1056/NEJMsa1211128. Numbers from "
               "the Results/Conclusions paragraph of the abstract (PMID "
               "23343063); full-text tables were paywalled and not "
               "independently checked.")
    add("smoking_survival_25_79_never_female", "Probability of surviving from age 25 to 79, women who never smoked", 0.70, jha_src)
    add("smoking_survival_25_79_current_female", "Probability of surviving from age 25 to 79, female current smokers", 0.38, jha_src)
    add("smoking_survival_25_79_never_male", "Probability of surviving from age 25 to 79, men who never smoked", 0.61, jha_src)
    add("smoking_survival_25_79_current_male", "Probability of surviving from age 25 to 79, male current smokers", 0.26, jha_src)
    add("smoking_hr_allcause_current_vs_never_female", "All-cause mortality hazard ratio, female current smokers vs never smokers, ages 25-79 (99% CI 2.7-3.3)", 3.0, jha_src)
    add("smoking_hr_allcause_current_vs_never_male", "All-cause mortality hazard ratio, male current smokers vs never smokers, ages 25-79 (99% CI 2.4-3.1)", 2.8, jha_src)
    add("smoking_life_expectancy_loss_current_vs_never_years", "Life expectancy shortened among current smokers vs never smokers (\"more than 10 years\" per abstract - floor value)", 10.0, jha_src)
    add("smoking_years_gained_quit_25_34", "Years of life gained by quitting smoking at age 25-34 vs continuing to smoke", 10.0, jha_src)
    add("smoking_years_gained_quit_35_44", "Years of life gained by quitting smoking at age 35-44 vs continuing to smoke", 9.0, jha_src)
    add("smoking_years_gained_quit_45_54", "Years of life gained by quitting smoking at age 45-54 vs continuing to smoke", 6.0, jha_src)
    add("smoking_years_gained_quit_55_64", "Years of life gained by quitting smoking at age 55-64 vs continuing to smoke",
        4.0, jha_src + " NOTE: the 55-64 figure is not in the abstract; it is reported by secondary sources "
        "(e.g. search-engine summaries of the paper) that we could not independently verify against the "
        "primary NEJM table (paywalled, 403 on direct fetch). LOW CONFIDENCE - flagged, do not treat as "
        "verified the way the other Jha 2013 numbers are.")

    # --- Income: Chetty et al., JAMA 2016 (PMID 27063997) + Opportunity Insights Table 1 ---
    chetty_src = ("Chetty R et al. \"The Association Between Income and Life "
                  "Expectancy in the United States, 2001-2014.\" JAMA. 2016 "
                  "Apr 26;315(16):1750-66. doi:10.1001/jama.2016.4226. "
                  "Numbers from the Results paragraph of the abstract (PMID "
                  "27063997, PMCID PMC4866586).")
    add("income_le40_gap_top1_bottom1_male", "Gap in life expectancy at 40 between richest 1% and poorest 1% of household income, men (95% CI 14.4-14.8)", 14.6, chetty_src)
    add("income_le40_gap_top1_bottom1_female", "Gap in life expectancy at 40 between richest 1% and poorest 1% of household income, women (95% CI 9.9-10.3)", 10.1, chetty_src)

    for gnd_key, gnd_label in [("male", "men"), ("female", "women")]:
        p1 = oi[(gnd_key, 1)]
        p90 = oi[(gnd_key, 90)]
        p100 = oi[(gnd_key, 100)]
        add(f"income_le40_pctile1_{gnd_key}", f"Life expectancy at 40 (expected age at death), {gnd_label}, household income percentile 1 (mean hh income ~${p1['hh_inc_age40']:,.0f})", round(p1["le_agg"], 2), oi_src)
        add(f"income_le40_pctile90_{gnd_key}", f"Life expectancy at 40 (expected age at death), {gnd_label}, household income percentile 90 (mean hh income ~${p90['hh_inc_age40']:,.0f}, close to $150k)", round(p90["le_agg"], 2), oi_src)
        add(f"income_le40_pctile100_{gnd_key}", f"Life expectancy at 40 (expected age at death), {gnd_label}, household income percentile 100 (mean hh income ~${p100['hh_inc_age40']:,.0f})", round(p100["le_agg"], 2), oi_src)

    add("income_150k_household_percentile_2023",
        "Percentile of the U.S. household income distribution corresponding to $150,000/year (share of households with income < $150,000)",
        76.1,
        "U.S. Census Bureau, Current Population Survey, 2024 Annual Social "
        "and Economic Supplement (CPS ASEC), Table HINC-06 \"Income "
        "Distribution to $250,000 or More for Households: 2023\", "
        "https://www2.census.gov/programs-surveys/cps/tables/hinc-06/2024/"
        "hinc06.xlsx. Computed by summing the 'All races' household counts "
        "in income bins below $150,000 (100,667 of 132,214 thousand "
        "households) - see sources_gun.py sibling calc in this script's "
        "history / raw/published/census-hinc06-2023.xlsx.")

    # --- Education: Case & Deaton ---
    cd2023_src = ("Case A, Deaton A. \"Accounting for the Widening Mortality "
                  "Gap Between Americans With and Without a BA.\" Brookings "
                  "Papers on Economic Activity, Fall 2023 (unembargoed "
                  "draft), p.12 and p.15. Uses the '60e25' measure: expected "
                  "years of life between the 25th and 85th birthdays. "
                  "Downloaded from https://www.brookings.edu/wp-content/"
                  "uploads/2023/09/1_Case-Deaton_unembargoed.pdf.")
    add("education_ba_gap_adult_le_1992", "Gap in adult life expectancy (expected years lived 25-85), BA vs no BA, 1992, both sexes", 2.6, cd2023_src)
    add("education_ba_gap_adult_le_2019", "Gap in adult life expectancy (expected years lived 25-85), BA vs no BA, 2019, both sexes", 5.0, cd2023_src)
    add("education_ba_gap_adult_le_2021", "Gap in adult life expectancy (expected years lived 25-85), BA vs no BA, 2021 (pandemic), both sexes", 6.9, cd2023_src)
    add("education_ba_gap_adult_le_2019_male", "Gap in adult life expectancy (expected years lived 25-85), BA vs no BA, 2019, men", 6.3, cd2023_src)
    add("education_ba_gap_adult_le_2019_female", "Gap in adult life expectancy (expected years lived 25-85), BA vs no BA, 2019, women", 3.8, cd2023_src)
    add("education_ba_gap_adult_le_1992_male", "Gap in adult life expectancy (expected years lived 25-85), BA vs no BA, 1992, men", 4.2, cd2023_src)
    add("education_ba_gap_adult_le_1992_female", "Gap in adult life expectancy (expected years lived 25-85), BA vs no BA, 1992, women", 1.6, cd2023_src)

    cd2021_src = ("Case A, Deaton A. \"Life expectancy in adulthood is "
                  "falling for those without a BA degree, but as "
                  "educational gaps have widened, racial gaps have "
                  "narrowed.\" Proc Natl Acad Sci U S A. 2021 Mar "
                  "16;118(11):e2024777118. PMID 33836611. Qualitative "
                  "finding from the abstract only (widening 1990-2018 gap "
                  "in expected years lived 25-75); we could not "
                  "independently verify specific numeric table values "
                  "(e.g. exact 1990/2018 levels) from the paywalled full "
                  "text with high confidence, so no point-value benchmark "
                  "row is given for this paper's own 25-75 measure - use "
                  "the Brookings 2023 25-85 measure above instead.")
    add("education_ba_gap_widening_1990_2018_qualitative",
        "Case & Deaton 2021 PNAS: BA/no-BA gap in expected years lived 25-75 widened steadily 1990-2018 for the population overall, for men and women, and for Black and White people (qualitative only, from abstract; set to 1 as a flag, not a magnitude)",
        1, cd2021_src)

    edu_nchs_src = ("NVSR Vol 74 No 4, \"Deaths: Final Data for 2022\" (Xu "
                    "JQ et al. 2025), Table 14 \"Number of deaths, death "
                    "rate, and age-adjusted death rate for ages 25-64, by "
                    "educational attainment and sex: United States, 2022\", "
                    "report p.86.")
    add("education_death_rate_lessthanhs_2022", "Age-adjusted death rate, ages 25-64, less than high school diploma or GED, both sexes, per 100,000, 2022", 695.7, edu_nchs_src)
    add("education_death_rate_hsged_2022", "Age-adjusted death rate, ages 25-64, high school diploma or GED, both sexes, per 100,000, 2022", 724.4, edu_nchs_src)
    add("education_death_rate_somecollege_2022", "Age-adjusted death rate, ages 25-64, some college or collegiate degree, both sexes, per 100,000, 2022", 220.3, edu_nchs_src)
    add("education_death_rate_ratio_hsged_vs_somecollege_2022", "Ratio of age-adjusted death rate (ages 25-64, 2022): HS/GED vs some college or collegiate degree (\"more than 3 times\" per report text)", round(724.4 / 220.3, 2), edu_nchs_src)

    with open(OUT, "w") as f:
        json.dump(benchmarks, f, indent=2)
    print(f"Wrote {OUT} with {len(benchmarks)} benchmark rows")


if __name__ == "__main__":
    build()
