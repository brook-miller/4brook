import type { OddsModel } from '../model/types.ts'

interface MethodsProps {
  id?: string
  mock: boolean
  model: OddsModel
}

export function Methods({ id, mock, model }: MethodsProps) {
  return (
    <div id={id} className="rounded-xl border border-gray-800 p-4 md:p-5" style={{ background: '#1a1a19' }}>
      <h3 className="text-sm font-semibold text-white mb-3">Methodology &amp; caveats</h3>
      <div className="space-y-3 text-sm text-gray-300 leading-relaxed">
        <p>
          <span className="font-medium text-gray-100">Baseline.</span> The starting curve is the current U.S. period life
          table (NCHS), which gives the annual chance of death at every age for the average person of your sex today.
        </p>
        <p>
          <span className="font-medium text-gray-100">One combined model, not stacked ratios.</span>{' '}
          {model.factors.map((f) => f.label).join(', ')} are fit together in a single model on NHIS survey respondents
          linked to their death records (NCHS Linked Mortality Files), instead of multiplying independently published
          hazard ratios. Correlated factors like education and income would double-count part of the same effect if
          multiplied separately.
        </p>
        <p>
          <span className="font-medium text-gray-100">One person, top changes.</span> This page is about a single
          profile - yours. Every factor above is ranked by how many years of life expectancy changing it would add,
          and the two highest-ranked changes that clear a small floor (0.25 years) are drawn on the chart alongside
          you. Some ranked changes are circumstances - things like education or income that aren&apos;t a habit you
          can just decide to change - and are marked apart from the rest, though they&apos;re still ranked honestly
          alongside everything else. Additional factors the underlying data adds over time (for example exercise or
          alcohol use) are ranked and rendered the same generic way, with no separate treatment.
        </p>
        <p>
          <span className="font-medium text-gray-100">Effects change with age.</span> A given factor&apos;s effect on
          your risk is estimated separately for different age bands, since most risk ratios shrink as people get
          older (a pack-a-day habit costs relatively more at 40 than at 80), and interpolated smoothly by age between
          bands rather than stepping abruptly at a boundary.
        </p>
        <p>
          <span className="font-medium text-gray-100">Calibrated to today&apos;s life table.</span> The model is scaled
          so that averaging across the whole population, at every age, reproduces the official life table exactly -
          your curve and the &ldquo;average person&rdquo; curve are built the same way, just for different inputs.
        </p>
        <p>
          <span className="font-medium text-gray-100">&ldquo;Quit now.&rdquo;</span> A current smoker&apos;s lever isn&apos;t
          a level you can jump straight to - nobody can instantly become a never-smoker. It simulates quitting today and
          walking the same recovery path a real former smoker follows: elevated risk right after quitting, falling in
          steps as years-since-quit passes 10 and then 20 years. Former smokers and people who haven&apos;t smoked don&apos;t
          get a smoking lever, since there&apos;s no single "next step" action left to rank for them.
        </p>
        <p>
          <span className="font-medium text-gray-100">Gun ownership is modeled differently.</span> It is not in any
          study that tracks all-cause mortality, so it isn&apos;t a multiplier on your overall risk. Instead it&apos;s
          added as a separate, cause-specific excess risk covering firearm suicide and homicide only, sized from a
          California cohort of roughly 26 million adults linking handgun purchase records to death records (Studdert
          et al.). A household with no gun gets a small offsetting reduction so the population average still comes out
          right.
        </p>
        <p>
          <span className="font-medium text-gray-100">Cause of death.</span> Each age&apos;s deaths are split across nine
          causes (heart disease, cancer, respiratory disease, stroke, Alzheimer&apos;s, diabetes, unintentional injury,
          suicide &amp; homicide, and other) using each cause&apos;s own share of deaths at that age, adjusted by how
          much your specific factors affect that cause - then rescaled so the causes still add up to your overall
          risk. A heavy smoker&apos;s mix shifts toward cancer and respiratory disease; the gun term only ever adds to
          suicide &amp; homicide.
        </p>
        <p>
          <span className="font-medium text-gray-100">The income cutoff.</span> &ldquo;$150k+&rdquo; approximates a
          household income at least 5&times; the federal poverty line, the income proxy available in the underlying
          survey data - not a literal $150,000 line.
        </p>
        <p>
          <span className="font-medium text-gray-100">Associations, not causes.</span> Every factor here is an
          association from observational data, adjusted for the others in the model but not a randomized experiment.
          Some of the effect - especially for income - likely reflects factors correlated with income (access to care,
          neighborhood, stress) rather than income itself. Gun ownership is the least certain: it is not causal, and
          the underlying cohort cannot fully rule out confounding (people who own guns may differ from those who
          don&apos;t in other risk-relevant ways).
        </p>
        <p>
          <span className="font-medium text-gray-100">What isn&apos;t modeled.</span> Family history, existing medical
          conditions, diet, and marital status are real, well-documented mortality factors with no input above. Race
          is deliberately excluded as an input. The uncertainty band shown around each curve reflects sampling error
          in the modeled factors only - it does not capture everything this tool leaves out.
        </p>

        {model.meta.notes.length > 0 && (
          <div className="pt-2">
            <p className="font-medium text-gray-100 mb-1.5">How we checked it</p>
            <ul className="list-disc pl-5 space-y-1.5 text-gray-300">
              {model.meta.notes.map((note, i) => (
                <li key={i}>{note}</li>
              ))}
            </ul>
          </div>
        )}

        {mock && (
          <p className="text-gray-500 text-xs pt-1">
            Every number on this page is currently a placeholder (see the banner above) while the real model is being
            built from NCHS and NHIS data. This section describes the method the finished model will use.
          </p>
        )}
      </div>
    </div>
  )
}
