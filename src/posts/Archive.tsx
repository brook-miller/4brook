import { posts, formatDate } from '../components/posts'
import { Footer } from '../components/Footer'

const PER_PAGE = 10

function currentPage(pages: number) {
  const n = Number(new URLSearchParams(location.search).get('page')) || 1
  return Math.min(Math.max(1, Math.floor(n)), pages)
}

export function Archive() {
  const pages = Math.max(1, Math.ceil(posts.length / PER_PAGE))
  const page = currentPage(pages)
  const shown = posts.slice((page - 1) * PER_PAGE, page * PER_PAGE)
  const link = (n: number) => (n === 1 ? '/posts/' : `/posts/?page=${n}`)

  return (
    <div className="min-h-screen bg-gray-950 text-gray-300">
      <main className="max-w-3xl mx-auto px-6 pt-16 pb-12">
        <a href="/" className="text-sm text-gray-400 hover:text-blue-400 transition-colors">← 4brook.com</a>
        <h1 className="text-3xl font-semibold text-white mt-6 mb-10">All posts</h1>
        <ol className="flex flex-col divide-y divide-gray-800 border-y border-gray-800">
          {shown.map((p) => (
            <li key={p.url}>
              <a href={p.url} className="group grid sm:grid-cols-[8rem_1fr] gap-1 sm:gap-6 py-5">
                <time dateTime={p.date} className="text-sm text-gray-500 pt-0.5">{formatDate(p.date)}</time>
                <span className="flex flex-col gap-1">
                  <span className="text-white font-semibold group-hover:text-blue-400 transition-colors">{p.title}</span>
                  <span className="text-sm text-gray-400 leading-relaxed">{p.description}</span>
                </span>
              </a>
            </li>
          ))}
        </ol>
        {pages > 1 && (
          <nav className="flex items-center justify-between mt-8 text-sm" aria-label="Pages">
            {page > 1 ? <a href={link(page - 1)} className="text-gray-300 hover:text-blue-400">← Newer</a> : <span />}
            <span className="text-gray-500">Page {page} of {pages}</span>
            {page < pages ? <a href={link(page + 1)} className="text-gray-300 hover:text-blue-400">Older →</a> : <span />}
          </nav>
        )}
      </main>
      <Footer />
    </div>
  )
}
