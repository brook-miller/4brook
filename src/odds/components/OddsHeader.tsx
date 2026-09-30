export function OddsHeader() {
  return (
    <header className="relative">
      <div className="h-40 md:h-48 bg-gradient-to-br from-blue-900 via-blue-800 to-cyan-900 overflow-hidden">
        <div className="absolute inset-0 h-40 md:h-48 opacity-40">
          <div className="absolute top-4 left-1/4 w-56 h-56 bg-blue-500 rounded-full blur-3xl" />
          <div className="absolute top-8 right-1/4 w-44 h-44 bg-cyan-400 rounded-full blur-3xl" />
        </div>
        {/* Fades the gradient into the page background instead of a hard edge right under the title. */}
        <div className="absolute inset-x-0 bottom-0 h-20 bg-gradient-to-b from-transparent to-gray-950" />
      </div>

      <div className="max-w-7xl mx-auto px-6 -mt-16 md:-mt-20 relative z-10">
        <a
          href="/"
          className="inline-flex items-center gap-1 text-xs font-medium text-cyan-200/80 hover:text-cyan-100 transition-colors mb-3"
        >
          &larr; 4brook.com
        </a>
        <h1 className="text-4xl md:text-5xl font-bold text-white tracking-tight">Odds</h1>
        <p className="text-lg text-gray-300 mt-3 max-w-3xl" style={{ textWrap: 'pretty' }}>
          Your cumulative chance of living to any age from today, and which habits move it most.
        </p>
        <p className="flex items-start gap-1.5 text-sm text-gray-400 mt-4 max-w-3xl">
          <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4 mt-0.5 shrink-0">
            <path fillRule="evenodd" d="M10 1a4.5 4.5 0 00-4.5 4.5V9H5a2 2 0 00-2 2v6a2 2 0 002 2h10a2 2 0 002-2v-6a2 2 0 00-2-2h-.5V5.5A4.5 4.5 0 0010 1zm3 8V5.5a3 3 0 10-6 0V9h6z" clipRule="evenodd" />
          </svg>
          <span>
            Your answers never leave this page and are never stored: no server, no cookies, no tracking. They live only in the
            page address, which is how Copy link works.
          </span>
        </p>
      </div>
    </header>
  )
}
