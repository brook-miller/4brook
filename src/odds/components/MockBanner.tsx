// Status token (warning), always icon + label per the dataviz skill's status-color
// rule - a status color never carries meaning through hue alone.
export function MockBanner() {
  return (
    <div
      role="status"
      className="flex items-start gap-3 rounded-xl border border-[#fab219]/30 bg-[#fab219]/10 px-4 py-3 text-sm"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        fill="currentColor"
        className="w-5 h-5 shrink-0 mt-0.5 text-[#fab219]"
      >
        <path
          fillRule="evenodd"
          d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.63-1.516 2.63H3.72c-1.347 0-2.189-1.463-1.515-2.63L8.485 2.495zM10 6a.75.75 0 01.75.75v3.5a.75.75 0 01-1.5 0v-3.5A.75.75 0 0110 6zm0 8a1 1 0 100-2 1 1 0 000 2z"
          clipRule="evenodd"
        />
      </svg>
      <p className="text-gray-200">
        <span className="font-semibold text-[#fab219]">Prototype &mdash; placeholder data.</span>{' '}
        Every number on this page is illustrative: a hand-tuned mortality curve and round-number risk
        ratios shaped like the literature, not fit to real data yet. The real model is being built from
        NCHS life tables and NHIS-linked mortality microdata; nothing here should be read as a personal
        estimate. See <span className="text-gray-400">Methods &amp; caveats</span> below.
      </p>
    </div>
  )
}
