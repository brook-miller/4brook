interface SliderProps {
  id: string
  label: string
  min: number
  max: number
  step?: number
  value: number
  onChange: (value: number) => void
  formatValue: (value: number) => string
  help?: string
}

export function Slider({ id, label, min, max, step = 1, value, onChange, formatValue, help }: SliderProps) {
  return (
    <div>
      <div className="flex items-baseline justify-between mb-1.5">
        <label htmlFor={id} className="text-sm font-medium text-gray-300">
          {label}
        </label>
        <span className="text-base font-semibold text-white tabular-nums">{formatValue(value)}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full h-2 rounded-lg cursor-pointer accent-[#3987e5] bg-gray-800"
      />
      {help && <p className="mt-1.5 text-xs text-gray-500">{help}</p>}
    </div>
  )
}
