import { fileURLToPath, URL } from 'node:url'
import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Dev-only helper for static pages in public/ (e.g. /ai-capex/). Serves
// /dir/ as /dir/index.html like GitHub Pages does, and accepts POST /__save
// from public/edit.js so copy edited in the browser is written back to disk.
// Homepage copy lives in the React components, so POST /__save-src swaps the
// old text for the new text in src/App.tsx and src/components/*.tsx. The old
// text has to match exactly one place (line wraps in JSX are tolerated).
const srcFiles = () => {
  const dir = fileURLToPath(new URL('./src/components', import.meta.url))
  return [
    fileURLToPath(new URL('./src/App.tsx', import.meta.url)),
    ...fs.readdirSync(dir).filter((f) => f.endsWith('.tsx')).map((f) => path.join(dir, f)),
  ]
}

function replaceInSource(from: string, to: string): { from: string; ok: boolean; error?: string } {
  const words = from.trim().split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (!words[0]) return { from, ok: false, error: 'empty text' }
  const re = new RegExp(words.join('\\s+'), 'g')
  const hits: { file: string; src: string; index: number; len: number }[] = []
  for (const file of srcFiles()) {
    const src = fs.readFileSync(file, 'utf8')
    for (const m of src.matchAll(re)) hits.push({ file, src, index: m.index, len: m[0].length })
  }
  if (hits.length !== 1) return { from, ok: false, error: hits.length ? 'text appears in more than one place' : 'text not found in source (it may be generated)' }
  const { file, src, index, len } = hits[0]
  const before = src[index - 1]
  const after = src[index + len]
  let out = to.trim()
  if (["'", '"', '`'].includes(before) && before === after) {
    // Inside a string literal: escape backslashes and the quote character.
    out = out.replace(/\\/g, '\\\\').split(before).join('\\' + before)
  } else if (/[{}<>]/.test(out)) {
    return { from, ok: false, error: 'JSX text cannot contain { } < >' }
  }
  fs.writeFileSync(file, src.slice(0, index) + out + src.slice(index + len))
  return { from, ok: true }
}

function localEdit(): Plugin {
  const pub = fileURLToPath(new URL('./public', import.meta.url))
  return {
    name: 'local-edit',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0]
        if (req.method === 'POST' && url === '/__save') {
          let body = ''
          req.on('data', (c) => (body += c))
          req.on('end', () => {
            try {
              const { page, html } = JSON.parse(body) as { page: string; html: string }
              let rel = decodeURIComponent(page).replace(/^\/+/, '')
              if (rel === '' || rel.endsWith('/')) rel += 'index.html'
              const file = path.resolve(pub, rel)
              if (!file.startsWith(pub + path.sep) || !file.endsWith('.html') || !fs.existsSync(file)) {
                res.statusCode = 400
                res.end('Not an existing HTML file under public/')
                return
              }
              fs.writeFileSync(file, html)
              res.end('ok')
            } catch (e) {
              res.statusCode = 500
              res.end(String(e))
            }
          })
          return
        }
        if (req.method === 'POST' && url === '/__save-src') {
          let body = ''
          req.on('data', (c) => (body += c))
          req.on('end', () => {
            try {
              const { changes } = JSON.parse(body) as { changes: { from: string; to: string }[] }
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify(changes.map((c) => replaceInSource(c.from, c.to))))
            } catch (e) {
              res.statusCode = 500
              res.end(String(e))
            }
          })
          return
        }
        if (req.method === 'GET' && url !== '/' && url.endsWith('/') && fs.existsSync(path.join(pub, url, 'index.html'))) {
          req.url = url + 'index.html'
        }
        next()
      })
    },
  }
}

// Build-only: writes dist/sitemap.xml from the post list in src/components/posts.tsx, so a
// new post is in the sitemap as soon as it's added there. Read as text (the config can't
// import TSX); each post needs a url: '...' line followed by a date: 'YYYY-MM-DD' line, and
// may have an updated: 'YYYY-MM-DD' line right after it, used as the page's lastmod.
function sitemap(): Plugin {
  const SITE = 'https://4brook.com'
  return {
    name: 'sitemap',
    apply: 'build',
    generateBundle() {
      const src = fs.readFileSync(fileURLToPath(new URL('./src/components/posts.tsx', import.meta.url)), 'utf8')
      const posts = [...src.matchAll(/url:\s*'([^']+)',\s*date:\s*'(\d{4}-\d{2}-\d{2})',(?:\s*updated:\s*'(\d{4}-\d{2}-\d{2})',)?/g)]
        .map((m) => ({ url: m[1], date: m[3] ?? m[2] }))
      if (!posts.length) throw new Error('sitemap: no posts found in src/components/posts.tsx')
      const newest = posts.map((p) => p.date).sort().at(-1)
      const pages = [{ url: '/', date: newest }, { url: '/posts/', date: newest }, ...posts]
      const xml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        ...pages.map((p) => `  <url><loc>${SITE}${p.url}</loc><lastmod>${p.date}</lastmod></url>`),
        '</urlset>',
        '',
      ].join('\n')
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: xml })
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localEdit(), sitemap()],
  base: '/',
  build: {
    // Vite 8 bundles with Rolldown; `rolldownOptions` is the current option
    // (rollupOptions is kept only as a deprecated alias). Multi-page app: both
    // the homepage and /odds/ need their own HTML entry in the same build.
    rolldownOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        odds: fileURLToPath(new URL('./odds/index.html', import.meta.url)),
        posts: fileURLToPath(new URL('./posts/index.html', import.meta.url)),
        // The /odds1/../odds4/ design variants are dev-only now (v2 won and is served
        // at /odds/), so they are no longer part of the production build.
      },
    },
  },
})
