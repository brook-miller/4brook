// Local copy editor. Only active on localhost with the Vite dev server running
// (it posts to /__save and /__save-src, see vite.config.ts). Click the pencil,
// edit text in place, click Save. Static pages in public/ get their HTML file
// rewritten; the React homepage gets its component source patched.
(function () {
  if (!['localhost', '127.0.0.1'].includes(location.hostname)) return

  const SEL = 'main h1, main h2, main p, main li, main figcaption'
  // Only static copy: skip anything that has or contains an id, since those
  // are filled in by the page's scripts and would bake generated output into the file.
  const editable = (root) =>
    [...root.querySelectorAll(SEL)].filter((el) => !el.id && !el.querySelector('[id]') && !el.closest('[id]'))

  const css = document.createElement('style')
  css.textContent = `
.le-bar{position:fixed;right:16px;bottom:16px;z-index:9999;display:flex;gap:8px;font:14px ui-sans-serif,system-ui,sans-serif}
.le-bar button{display:inline-flex;align-items:center;gap:6px;padding:8px 14px;border-radius:999px;border:1px solid var(--rule,#c3c2b7);background:var(--card,#f3f2ee);color:var(--ink,#0b0b0b);cursor:pointer;font:inherit}
.le-bar button.primary{background:var(--accent,#0f6e56);border-color:var(--accent,#0f6e56);color:#fff}
.le-msg{align-self:center;color:var(--ink2,#52514e)}
[data-le]{outline:1px dashed var(--accent,#0f6e56);outline-offset:3px;border-radius:2px}
[data-le]:focus{outline-style:solid;background:var(--accent-bg,#e1f5ee)}`
  document.head.appendChild(css)

  const pencil =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L18.5 9.5a2.8 2.8 0 0 0-4-4L4 16v4"/><path d="M13.5 6.5l4 4"/></svg>'
  const bar = document.createElement('div')
  bar.className = 'le-bar'
  document.body.appendChild(bar)

  const btn = (label, cls, fn) => {
    const b = document.createElement('button')
    b.innerHTML = label
    if (cls) b.className = cls
    b.addEventListener('click', fn)
    return b
  }
  const msg = (t) => {
    const s = document.createElement('span')
    s.className = 'le-msg'
    s.textContent = t
    return s
  }

  function idle(note) {
    bar.replaceChildren(...(note ? [msg(note)] : []), btn(pencil + 'Edit copy', '', start))
  }

  // React pages (the homepage) keep their copy in src/, so edits are sent as
  // old text -> new text and the dev server patches the component source.
  const reactRoot = document.getElementById('root')
  const original = new Map()
  const textLeaves = () =>
    [...reactRoot.querySelectorAll('*')].filter(
      (el) =>
        !el.closest('svg, .le-bar') &&
        el.childNodes.length > 0 &&
        [...el.childNodes].every((n) => n.nodeType === Node.TEXT_NODE) &&
        el.textContent.trim(),
    )

  function start() {
    const els = reactRoot ? textLeaves() : editable(document)
    els.forEach((el) => {
      if (reactRoot) original.set(el, el.textContent)
      el.contentEditable = reactRoot ? 'plaintext-only' : 'true'
      el.dataset.le = ''
    })
    bar.replaceChildren(btn('Cancel', '', () => location.reload()), btn('Save', 'primary', reactRoot ? saveSrc : save))
  }

  async function saveSrc() {
    const changes = [...original]
      .filter(([el, from]) => el.textContent !== from)
      .map(([el, from]) => ({ from, to: el.textContent }))
    original.forEach((_, el) => {
      el.removeAttribute('contenteditable')
      el.removeAttribute('data-le')
    })
    original.clear()
    if (!changes.length) return idle('No changes')
    bar.replaceChildren(msg('Saving...'))
    try {
      const r = await fetch('/__save-src', { method: 'POST', body: JSON.stringify({ changes }) })
      if (!r.ok) throw new Error(await r.text())
      const res = await r.json()
      const bad = res.filter((x) => !x.ok)
      if (!bad.length) return idle(`Saved ${res.length} change${res.length > 1 ? 's' : ''} to src/`)
      idle(`${res.length - bad.length} saved, ${bad.length} failed`)
      alert('Not saved:\n\n' + bad.map((b) => `"${b.from.slice(0, 60)}": ${b.error}`).join('\n'))
    } catch (e) {
      idle('Save failed: ' + e.message)
    }
  }

  // Paste as plain text so formatting from other apps doesn't leak in.
  document.addEventListener('paste', (e) => {
    if (!e.target.closest || !e.target.closest('[data-le]')) return
    e.preventDefault()
    document.execCommand('insertText', false, e.clipboardData.getData('text/plain'))
  })

  async function save() {
    bar.replaceChildren(msg('Saving...'))
    try {
      const src = location.pathname.endsWith('/') ? location.pathname + 'index.html' : location.pathname
      const text = await (await fetch(src, { cache: 'no-store' })).text()
      const doc = new DOMParser().parseFromString(text, 'text/html')
      const live = editable(document)
      const orig = editable(doc)
      if (live.length !== orig.length) throw new Error('Page structure changed since load; reload and try again.')
      live.forEach((el, i) => {
        el.removeAttribute('contenteditable')
        el.removeAttribute('data-le')
        // A block whose text was deleted entirely (browsers leave <p><br></p>) is removed,
        // along with the line break before it, instead of saving an empty line.
        if (!el.textContent.trim() && !el.querySelector('img, svg, canvas')) {
          const prev = orig[i].previousSibling
          if (prev && prev.nodeType === Node.TEXT_NODE && !prev.textContent.trim()) prev.remove()
          orig[i].remove()
          el.remove()
          return
        }
        orig[i].innerHTML = el.innerHTML
      })
      const html = '<!doctype html>\n' + doc.documentElement.outerHTML + '\n'
      const r = await fetch('/__save', { method: 'POST', body: JSON.stringify({ page: src, html }) })
      if (!r.ok) throw new Error(await r.text())
      idle('Saved to ' + src.replace(/^\//, 'public/'))
    } catch (e) {
      idle('Save failed: ' + e.message)
    }
  }

  idle()
})()
