import type { OddsModel } from '../model/types.ts'

interface OddsFooterProps {
  model: OddsModel
}

const DATE_FORMATTER = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'long', day: 'numeric' })

function formatGeneratedDate(generated: string): string {
  const d = new Date(generated)
  if (Number.isNaN(d.getTime())) return generated // fall back to the raw string rather than showing "Invalid Date"
  return DATE_FORMATTER.format(d)
}

export function OddsFooter({ model }: OddsFooterProps) {
  return (
    <footer className="max-w-7xl mx-auto px-6 pb-16">
      <div className="border-t border-gray-800 pt-8 space-y-6">
        <div className="text-xs text-gray-500 leading-relaxed space-y-1.5">
          <p>
            This tool is for general education about population risk factors. It is not medical advice, a diagnosis,
            or a prediction about you specifically - talk to a clinician about your own health.
          </p>
          <p>
            Model version {model.meta.version}, last updated {formatGeneratedDate(model.meta.generated)}. Underlying
            data years vary by source (see below); none of this reflects data more recent than each source&apos;s own
            latest release.
          </p>
          {model.meta.mock && <p className="text-[#fab219]/90">Every figure above is placeholder/mock data - see the banner at the top of the page.</p>}
        </div>

        <div>
          <h4 className="text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">Data sources</h4>
          <ul className="text-xs text-gray-500 space-y-1.5">
            {model.meta.sources.map((s) => (
              <li key={s.id}>
                <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-gray-400 hover:text-cyan-300 underline underline-offset-2 decoration-gray-700">
                  {s.label}
                </a>
                <span className="text-gray-600"> &mdash; {s.usedFor}</span>
              </li>
            ))}
          </ul>
          {model.meta.mock && (
            <p className="text-[11px] text-gray-600 mt-2">
              Source links are best-effort placeholders for this prototype and may point to a general topic page rather
              than the exact table or paper; the pipeline&apos;s <code>docs/SOURCES.md</code> is the authoritative,
              verified citation list once the real model lands.
            </p>
          )}
        </div>

        <p className="text-xs text-gray-700">&copy; {new Date().getFullYear()} Brook Miller</p>
      </div>
    </footer>
  )
}
