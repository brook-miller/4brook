import { Slider } from './Slider.tsx'

interface Change1Icons {
  label: string // lever phrase, e.g. "Quit smoking"
  color: string
  alive: number // out of 100, with change #1 applied
}

interface IconArrayProps {
  horizonAge: number
  minHorizon: number
  maxHorizon: number
  onHorizonChange: (age: number) => void
  youColor: string
  youAlive: number // out of 100
  change1: Change1Icons | null
}

export function IconArray({ horizonAge, minHorizon, maxHorizon, onHorizonChange, youColor, youAlive, change1 }: IconArrayProps) {
  const change1Alive = change1 ? Math.max(youAlive, change1.alive) : youAlive
  const extra = change1Alive - youAlive

  const cells = Array.from({ length: 100 }, (_, i) => {
    if (i < youAlive) return 'you' as const
    if (i < change1Alive) return 'change1' as const
    return 'dead' as const
  })

  const caption =
    change1 && extra > 0
      ? `${youAlive} of 100 alive at ${horizonAge}; ${change1.label.length > 0 ? change1.label[0].toLowerCase() + change1.label.slice(1) : change1.label} adds ${extra} more.`
      : `${youAlive} of 100 people like you are alive at ${horizonAge}.`

  return (
    <div className="rounded-xl border border-gray-800 p-4 md:p-5" style={{ background: '#1a1a19' }}>
      <h3 className="text-sm font-semibold text-white mb-1">100 people like you</h3>
      <p className="text-xs text-gray-400 mb-3">Drag to see how many are still alive at a given age.</p>

      <div className="mb-4 max-w-sm">
        <Slider id="icon-array-horizon" label="Age" min={minHorizon} max={maxHorizon} value={horizonAge} onChange={onHorizonChange} formatValue={(v) => `${v}`} />
      </div>

      <p className="text-sm mb-2">
        <span className="font-semibold" style={{ color: youColor }}>
          {youAlive}
        </span>
        <span className="text-gray-400"> of 100 alive</span>
        {change1 && extra > 0 && (
          <>
            <span className="text-gray-600">, </span>
            <span className="font-semibold" style={{ color: change1.color }}>
              +{extra}
            </span>
            <span className="text-gray-400"> with {change1.label.toLowerCase()}</span>
          </>
        )}
      </p>

      <div role="img" aria-label={caption} className="grid grid-cols-10 gap-[3px] max-w-[220px]">
        {cells.map((state, i) => (
          <span
            key={i}
            aria-hidden="true"
            className="aspect-square rounded-full"
            style={
              state === 'you'
                ? { background: youColor, border: 'none' }
                : state === 'change1' && change1
                  ? { background: 'transparent', border: `2px solid ${change1.color}` }
                  : { background: 'transparent', border: '1.5px solid #383835' }
            }
          />
        ))}
      </div>

      <p className="mt-2 text-xs text-gray-500">{caption}</p>
    </div>
  )
}
