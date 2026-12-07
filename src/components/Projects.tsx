import { ArrowUpRight } from './icons'

const projects = [
  {
    title: 'The Token Math',
    url: '/ai-capex/',
    description: "Token demand can grow fast. Token revenue can't grow fast enough to pay for the AI capex being built right now.",
  },
  {
    title: 'Nvidia Is Financing Its Own Demand',
    url: '/nvidia-financing/',
    description: 'About $306B of equity stakes, payment terms, capacity backstops and lease guarantees backing its customers, built from its SEC filings.',
  },
  {
    title: 'Odds',
    url: '/odds/',
    description: 'Your cumulative chance of living to any age, and which habits move it most.',
  },
]

export function Projects() {
  return (
    <section className="max-w-4xl mx-auto px-6 pb-16">
      <div className="border-t border-gray-800 pt-12">
        <h2 className="text-xl font-semibold text-white mb-6">Thought Experiments</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {projects.map((p) => (
            <a
              key={p.url}
              href={p.url}
              className="group flex flex-col gap-1 px-5 py-4 rounded-lg bg-gray-900 border border-gray-800 hover:border-gray-700 hover:bg-gray-800/80 transition-all"
            >
              <span className="flex items-center justify-between text-white font-semibold group-hover:text-blue-400 transition-colors">
                {p.title}
                <ArrowUpRight className="w-4 h-4 text-gray-600 group-hover:text-gray-400 transition-colors" />
              </span>
              <span className="text-sm text-gray-400 leading-relaxed">{p.description}</span>
            </a>
          ))}
        </div>
      </div>
    </section>
  )
}
