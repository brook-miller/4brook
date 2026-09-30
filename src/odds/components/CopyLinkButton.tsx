import { useState } from 'react'

function fallbackCopy(text: string): boolean {
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.focus()
  textarea.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  document.body.removeChild(textarea)
  return ok
}

export function CopyLinkButton() {
  const [copied, setCopied] = useState(false)
  // Set when both clipboard paths fail (e.g. embedded browsers that deny clipboard access):
  // show the URL pre-selected so it can be copied by hand.
  const [manualUrl, setManualUrl] = useState<string | null>(null)

  async function handleClick() {
    const url = window.location.href
    let ok = false
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url)
        ok = true
      }
    } catch {
      ok = false
    }
    if (!ok) ok = fallbackCopy(url)
    if (ok) {
      setManualUrl(null)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } else {
      setManualUrl(url)
    }
  }

  return (
    <span className="relative inline-flex">
      {manualUrl && (
        <span className="absolute right-0 top-full mt-2 z-20 w-72 rounded-lg border border-gray-700 bg-gray-900 p-2 shadow-xl">
          <label className="block text-xs text-gray-400 mb-1" htmlFor="odds-share-url">
            Couldn't copy automatically. Press Ctrl+C (Cmd+C on Mac):
          </label>
          <input
            id="odds-share-url"
            readOnly
            value={manualUrl}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            onBlur={() => setManualUrl(null)}
            className="w-full rounded border border-gray-700 bg-gray-950 px-2 py-1 text-xs text-gray-200"
          />
        </span>
      )}
      <button
        type="button"
        onClick={handleClick}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-700 text-sm font-medium text-gray-300 hover:text-white hover:border-gray-500 transition-colors"
      >
        <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4">
          <path d="M12.232 4.232a2.5 2.5 0 013.536 3.536l-1.225 1.224a.75.75 0 001.061 1.06l1.224-1.224a4 4 0 00-5.656-5.656l-3 3a4 4 0 00.225 5.865.75.75 0 00.977-1.138 2.5 2.5 0 01-.142-3.667l3-3z" />
          <path d="M11.603 7.963a.75.75 0 00-.977 1.138 2.5 2.5 0 01.142 3.667l-3 3a2.5 2.5 0 01-3.536-3.536l1.225-1.224a.75.75 0 00-1.061-1.06l-1.224 1.224a4 4 0 105.656 5.656l3-3a4 4 0 00-.225-5.865z" />
        </svg>
        {copied ? 'Copied' : 'Copy link'}
      </button>
    </span>
  )
}
