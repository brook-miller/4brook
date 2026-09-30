export function formatPercent(p: number, digits = 0): string {
  return `${(p * 100).toFixed(digits)}%`
}

export function formatYears(y: number, digits = 1): string {
  const sign = y > 0.05 ? '+' : y < -0.05 ? '' : '±'
  const shown = Math.abs(y).toFixed(digits)
  // Only exactly one is singular ("1.0 yr"); "0.4 yrs", "1.6 yrs".
  return `${sign}${y.toFixed(digits)} ${Number(shown) === 1 ? 'yr' : 'yrs'}`
}

export function formatAge(a: number, digits = 0): string {
  return a.toFixed(digits)
}

export function formatCompactYears(y: number): string {
  return `${y.toFixed(1)} years`
}
