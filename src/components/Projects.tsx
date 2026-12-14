import { ArrowUpRight } from './icons'
import { posts, formatDate } from './posts'

export function Projects() {
  return (
    <section className="max-w-4xl mx-auto px-6 pb-16">
      <div className="border-t border-gray-800 pt-12">
        <div className="flex items-baseline justify-between mb-6">
          <h2 className="text-xl font-semibold text-white">Posts</h2>
          <a href="/posts/" className="text-sm text-gray-400 hover:text-blue-400 transition-colors">
            All posts →
          </a>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {posts.slice(0, 4).map((p) => (
            <a
              key={p.url}
              href={p.url}
              className="group flex flex-col gap-1 px-5 py-4 rounded-lg bg-gray-900 border border-gray-800 hover:border-gray-700 hover:bg-gray-800/80 transition-all"
            >
              <span className="text-xs text-gray-500">{formatDate(p.date)}</span>
              <span className="flex items-center justify-between text-white font-semibold group-hover:text-blue-400 transition-colors">
                {p.title}
                <ArrowUpRight className="w-4 h-4 shrink-0 text-gray-600 group-hover:text-gray-400 transition-colors" />
              </span>
              <span className="text-sm text-gray-400 leading-relaxed">{p.description}</span>
            </a>
          ))}
        </div>
      </div>
    </section>
  )
}
