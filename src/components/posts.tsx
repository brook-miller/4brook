// Every post on the site, in one place. The homepage shows the newest 4; /posts/ pages
// through all of them. Add new posts here (any order; they are sorted by date).
export type Post = { title: string; url: string; date: string; updated?: string; description: string }

const all: Post[] = [
  {
    title: 'I Put My To-Do List on a TV Above My Desk',
    url: '/flipboard/',
    date: '2026-12-14',
    description: "I kept my to-dos in a paper notebook, so Claude couldn't see them. My iPad calendar was distracting. So I built Flipboard: tasks and meetings on a split-flap board over my desk.",
  },
  {
    title: 'Nvidia Is Financing Its Own Demand',
    url: '/nvidia-financing/',
    date: '2026-12-07',
    updated: '2026-12-14',
    description: 'About $302B of equity stakes, payment terms, capacity backstops and lease guarantees backing its customers, built from its SEC filings.',
  },
  {
    title: 'The Token Math',
    url: '/ai-capex/',
    date: '2026-10-17',
    description: "Token demand can grow fast. Token revenue can't grow fast enough to pay for the AI capex being built right now.",
  },
  {
    title: 'Odds',
    url: '/odds/',
    date: '2026-09-30',
    description: 'Your cumulative chance of living to any age, and which habits move it most.',
  },
]

export const posts = [...all].sort((a, b) => b.date.localeCompare(a.date))

export function formatDate(iso: string) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}
