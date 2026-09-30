// Single-profile state, synced to the URL hash (not the query string) so a
// profile can be shared as a link, e.g. #sex=f&age=42&smoking=current&...&horizon=85
// Read once on mount; written back on every change via history.replaceState.
// Round 3: replaces the two-person (a./b.) comparison - the page is about one
// person now, compared against the population average and their own top changes.

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { OddsModel } from '../model/types.ts'
import type { Profile } from '../model/engine.ts'

export const DEFAULT_HORIZON_AGE = 85
export const MIN_AGE = 25
export const MAX_AGE = 90

function defaultProfile(model: OddsModel): Profile {
  return {
    sex: 'female',
    age: 42,
    // Everyone starts at each factor's reference level except the *first*
    // listed factor (smoking, in both the mock and the real schema), bumped
    // one level off reference so the page has a real lever to show on load
    // instead of "you're already optimal" - without hardcoding a factor id.
    factors: Object.fromEntries(
      model.factors.map((f, i) => {
        if (i !== 0) return [f.id, f.reference]
        const firstNonReference = f.levels.find((l) => l.id !== f.reference)?.id
        return [f.id, firstNonReference ?? f.reference]
      }),
    ),
    additive: Object.fromEntries(model.additive.map((a) => [a.id, a.levels[0]?.id ?? ''])),
  }
}

function parseHash(model: OddsModel): { profile: Profile; horizonAge: number } {
  const fallback = defaultProfile(model)
  const fallbackState = { profile: fallback, horizonAge: DEFAULT_HORIZON_AGE }
  if (typeof window === 'undefined') return fallbackState

  const raw = window.location.hash.replace(/^#/, '')
  if (!raw) return fallbackState

  const params = new URLSearchParams(raw)
  const sexRaw = params.get('sex')
  const sex = sexRaw === 'm' ? 'male' : sexRaw === 'f' ? 'female' : fallback.sex

  const ageRaw = Number(params.get('age'))
  const age = Number.isFinite(ageRaw) && ageRaw >= MIN_AGE && ageRaw <= MAX_AGE ? ageRaw : fallback.age

  const factors: Record<string, string> = {}
  for (const f of model.factors) {
    const levelId = params.get(f.id)
    factors[f.id] = levelId && f.levels.some((l) => l.id === levelId) ? levelId : fallback.factors[f.id]
  }

  const additive: Record<string, string> = {}
  for (const af of model.additive) {
    const levelId = params.get(af.id)
    additive[af.id] = levelId && af.levels.some((l) => l.id === levelId) ? levelId : fallback.additive[af.id]
  }

  const horizonRaw = Number(params.get('horizon'))
  const horizonAge = Number.isFinite(horizonRaw) && horizonRaw > age && horizonRaw <= model.maxAge ? horizonRaw : DEFAULT_HORIZON_AGE

  return { profile: { sex, age, factors, additive }, horizonAge }
}

function writeHash(model: OddsModel, profile: Profile, horizonAge: number) {
  if (typeof window === 'undefined') return
  const params = new URLSearchParams()
  params.set('sex', profile.sex === 'male' ? 'm' : 'f')
  params.set('age', String(profile.age))
  for (const f of model.factors) params.set(f.id, profile.factors[f.id] ?? f.reference)
  for (const af of model.additive) params.set(af.id, profile.additive[af.id] ?? '')
  params.set('horizon', String(horizonAge))
  const next = `#${params.toString()}`
  if (window.location.hash !== next) {
    window.history.replaceState(null, '', next)
  }
}

export interface ProfileStateApi {
  profile: Profile
  horizonAge: number
  setSex: (sex: Profile['sex']) => void
  setAge: (age: number) => void
  setFactorLevel: (factorId: string, levelId: string) => void
  setAdditiveLevel: (additiveId: string, levelId: string) => void
  setHorizonAge: (age: number) => void
}

export function useProfileState(model: OddsModel): ProfileStateApi {
  const [state, setState] = useState(() => parseHash(model))

  // Populate the hash immediately on load (even before any edit) so "Copy
  // link" always captures the exact current state, including the default profile.
  useEffect(() => {
    writeHash(model, state.profile, state.horizonAge)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Re-sync if the hash changes without a full reload - browser back/forward,
  // or an in-page navigation to a different shared link.
  useEffect(() => {
    function onHashChange() {
      setState(parseHash(model))
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [model])

  const update = useCallback(
    (patch: (s: { profile: Profile; horizonAge: number }) => { profile: Profile; horizonAge: number }) => {
      setState((prev) => {
        const next = patch(prev)
        writeHash(model, next.profile, next.horizonAge)
        return next
      })
    },
    [model],
  )

  const setSex = useCallback((sex: Profile['sex']) => update((s) => ({ ...s, profile: { ...s.profile, sex } })), [update])
  const setAge = useCallback(
    (age: number) => {
      const clamped = Math.max(MIN_AGE, Math.min(MAX_AGE, Math.round(age)))
      update((s) => ({ ...s, profile: { ...s.profile, age: clamped } }))
    },
    [update],
  )
  const setFactorLevel = useCallback(
    (factorId: string, levelId: string) => update((s) => ({ ...s, profile: { ...s.profile, factors: { ...s.profile.factors, [factorId]: levelId } } })),
    [update],
  )
  const setAdditiveLevel = useCallback(
    (additiveId: string, levelId: string) => update((s) => ({ ...s, profile: { ...s.profile, additive: { ...s.profile.additive, [additiveId]: levelId } } })),
    [update],
  )
  const setHorizonAge = useCallback((age: number) => update((s) => ({ ...s, horizonAge: Math.round(age) })), [update])

  return useMemo(
    () => ({ profile: state.profile, horizonAge: state.horizonAge, setSex, setAge, setFactorLevel, setAdditiveLevel, setHorizonAge }),
    [state, setSex, setAge, setFactorLevel, setAdditiveLevel, setHorizonAge],
  )
}
