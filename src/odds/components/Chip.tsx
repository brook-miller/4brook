// v2 "Editorial chips and popovers": each sentence slot (sex/age/factor/
// additive) renders as a pill-shaped chip button that opens a custom popover
// listbox, instead of v1's native <select>. Keyboard model follows the ARIA
// "collapsible select-only listbox" pattern: DOM focus never leaves the
// button (aria-activedescendant points at the highlighted option), so Esc
// "returning focus" is automatic rather than something to manage - there's
// nowhere else focus went. Arrow keys move the highlight, Enter/Space
// commits, clicking outside or Escape closes without changing the value.
//
// All layout-critical / dynamic styling (popover position+size, lever
// colors, the years-gained badge) is inline `style`, not Tailwind classes -
// deliberately, per DESIGN.md's dev-server rescan trap: a brand-new utility
// class introduced only in a brand-new file can fail to compile on the
// long-running dev server, and this file (like the rest of v2) is brand new.
// Structural classes used below (rounded-full, border, px-2.5, py-0.5,
// font-semibold, inline-flex, items-center, gap-1, align-baseline, mx-0.5,
// first:ml-0, transition-colors, focus-visible:ring-2/ring-offset-2,
// pointer-events-none, w-2.5/h-2.5, bg-gray-900, border-gray-700,
// text-gray-100/300/400, rounded-xl, shadow-xl, overflow-hidden) were all
// verified already present elsewhere in the compiled codebase (several in
// v1's own Sentence.tsx) before use, so none of them risk the same trap.
//
// The popover listbox is rendered via a portal into `document.body`, not as
// a plain nested child - the chip sits inside the sentence's <p>, and a
// <div> (the listbox) is not valid HTML inside a <p>. Left un-portaled, the
// browser's HTML parser auto-closes the <p> the instant the listbox div
// appears and re-parents it, which silently diverges the live DOM from
// React's tree (a real hydration-error-class bug caught by testing keyboard
// interaction here - React's reconciliation went subtly wrong afterward,
// making the open button's own keydown handler seem to stop firing).

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import type { SentenceSlotPart } from '../sentence/phrases.ts'

interface ChipProps {
  slot: SentenceSlotPart
  /** Years gained if this slot's variable is the active Change #1/#2 lever - renders a small badge in the chip. Undefined for any other slot. */
  yearsGained?: number
  onChange: (value: string) => void
  /** The next sentence text starts with punctuation, so drop the right margin: "42." not "42 .". */
  beforePunctuation?: boolean
}

interface PanelPos {
  top: number
  left: number
  width: number
  maxHeight: number
}

const PANEL_MAX_WIDTH = 300
const VIEWPORT_MARGIN = 8

export function Chip({ slot, yearsGained, onChange, beforePunctuation }: ChipProps) {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const optionRefs = useRef<(HTMLDivElement | null)[]>([])
  const baseId = useId()
  const listboxId = `${baseId}-listbox`

  const [open, setOpen] = useState(false)
  const [highlighted, setHighlighted] = useState(0)
  const [pos, setPos] = useState<PanelPos | null>(null)

  // Ref-mirrors of `open`/`highlighted`, updated synchronously in the same
  // breath as the state setters below. The keydown handler reads these
  // instead of the `open`/`highlighted` state variables directly: a fast key
  // repeat (e.g. holding ArrowDown right after the Enter that opened the
  // popover) can fire a second keydown before React has committed the first
  // state update, so a handler reading `open` from its render closure would
  // still see `false` and re-run the "open" branch instead of "move down one
  // more" - silently swallowing a step. Refs sidestep that: they're current
  // the instant they're assigned, independent of render timing.
  const openRef = useRef(false)
  const highlightedRef = useRef(0)

  const selectedIndex = Math.max(0, slot.options.findIndex((o) => o.value === slot.value))
  const selectedLabel = slot.options[selectedIndex]?.label ?? slot.value

  const setHighlightedBoth = (value: number | ((i: number) => number)) => {
    setHighlighted((i) => {
      const next = typeof value === 'function' ? value(i) : value
      highlightedRef.current = next
      return next
    })
  }
  const openAt = (index: number) => {
    openRef.current = true
    highlightedRef.current = index
    setHighlighted(index)
    setOpen(true)
  }
  const close = () => {
    openRef.current = false
    setOpen(false)
  }
  const commit = (index: number) => {
    const opt = slot.options[index]
    if (opt) onChange(opt.value)
    close()
  }

  // Position the popover from the button's live rect, clamped so it can
  // never push the page's scrollWidth past the viewport (the same class of
  // bug DESIGN.md documents for v1's sizer span) - width and left are both
  // clamped inward from the viewport edges, and it's `position: fixed` (not
  // `absolute`), so it's never part of an ancestor's scrollable content.
  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return
    const rect = buttonRef.current.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const width = Math.min(PANEL_MAX_WIDTH, vw - VIEWPORT_MARGIN * 2)
    const left = Math.min(Math.max(rect.left, VIEWPORT_MARGIN), vw - width - VIEWPORT_MARGIN)
    const top = rect.bottom + 6
    const maxHeight = Math.max(160, vh - top - VIEWPORT_MARGIN)
    setPos({ top, left, width, maxHeight })
  }, [open])

  // Click outside closes.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (buttonRef.current?.contains(target) || panelRef.current?.contains(target)) return
      close()
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [open])

  // Close (rather than let it drift from its anchor) if the *page* scrolls
  // or resizes while open - it's fixed-positioned from a rect snapshot, not
  // re-anchored continuously. Listens on the capture phase so it also catches
  // scroll on some ancestor other than the page itself (scroll doesn't
  // bubble) - but that means it would otherwise also catch the listbox
  // panel's own internal scrolling (below, from `scrollIntoView` as arrow
  // keys move the highlight) and close the popover the instant a keyboard
  // move needed to scroll the list, a real bug caught by testing keyboard
  // nav past the panel's initial visible window. Ignore scroll events that
  // originate inside the panel itself to fix that.
  useEffect(() => {
    if (!open) return
    const onScrollOrResize = (e: Event) => {
      if (panelRef.current && e.target instanceof Node && panelRef.current.contains(e.target)) return
      close()
    }
    window.addEventListener('scroll', onScrollOrResize, true)
    window.addEventListener('resize', onScrollOrResize)
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true)
      window.removeEventListener('resize', onScrollOrResize)
    }
  }, [open])

  // Keep the highlighted option in view as arrow keys move it.
  useEffect(() => {
    if (!open) return
    optionRefs.current[highlighted]?.scrollIntoView({ block: 'nearest' })
  }, [open, highlighted])

  const onButtonKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (!openRef.current) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        openAt(selectedIndex)
      }
      return
    }
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        setHighlightedBoth((i) => Math.min(i + 1, slot.options.length - 1))
        break
      case 'ArrowUp':
        e.preventDefault()
        setHighlightedBoth((i) => Math.max(i - 1, 0))
        break
      case 'Home':
        e.preventDefault()
        setHighlightedBoth(0)
        break
      case 'End':
        e.preventDefault()
        setHighlightedBoth(slot.options.length - 1)
        break
      case 'Enter':
      case ' ':
        e.preventDefault()
        commit(highlightedRef.current)
        break
      case 'Escape':
        e.preventDefault()
        close()
        break
      case 'Tab':
        close()
        break
      default:
        break
    }
  }

  const accent = slot.leverColor
  // Chip renders at ~0.8x the surrounding sentence's font-size (itself set
  // via em on the button below) - big enough to read as part of the
  // editorial sentence, small enough that the pill shape doesn't overwhelm
  // it. `em` throughout (not a fixed px value) so the whole chip - badge,
  // chevron, padding via Tailwind's px-2.5/py-0.5 which are themselves
  // relative to the inherited font-size - scales with the responsive
  // sentence size set in Sentence.tsx, without a resize listener.
  const chipStyle: CSSProperties = {
    color: accent ?? '#e7e6e0',
    backgroundColor: accent ? `${accent}1f` : 'rgba(255,255,255,0.07)',
    borderColor: accent ? `${accent}80` : 'rgba(255,255,255,0.18)',
    fontSize: '0.8em',
    verticalAlign: '0.02em',
  }

  return (
    <span className="relative inline-block align-baseline mx-0.5 first:ml-0" style={beforePunctuation ? { marginRight: 0 } : undefined}>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-label={slot.fieldLabel}
        aria-activedescendant={open ? `${listboxId}-opt-${highlighted}` : undefined}
        onClick={() => (openRef.current ? close() : openAt(selectedIndex))}
        onKeyDown={onButtonKeyDown}
        className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-semibold cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#3987e5] focus-visible:ring-offset-2 focus-visible:ring-offset-[#1a1a19]"
        style={chipStyle}
      >
        <span>{selectedLabel}</span>
        {yearsGained != null && (
          <span
            style={{
              backgroundColor: accent ?? '#3987e5',
              color: '#141311',
              fontWeight: 800,
              fontSize: '0.62em',
              lineHeight: 1.6,
              borderRadius: 999,
              padding: '0 6px',
              whiteSpace: 'nowrap',
            }}
          >
            +{yearsGained.toFixed(1)} yrs
          </span>
        )}
        <svg aria-hidden="true" viewBox="0 0 12 12" className="pointer-events-none w-2.5 h-2.5" style={{ opacity: 0.75, flexShrink: 0 }}>
          <path d="M2.5 4.5L6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={panelRef}
            role="listbox"
            id={listboxId}
            aria-label={slot.fieldLabel}
            tabIndex={-1}
            className="fixed rounded-xl border shadow-xl overflow-hidden bg-gray-900 border-gray-700"
            style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight, overflowY: 'auto', zIndex: 60, padding: 4 }}
          >
            {slot.options.map((o, idx) => {
              const isSelected = o.value === slot.value
              const isHighlighted = idx === highlighted
              return (
                <div
                  key={o.value}
                  ref={(el) => {
                    optionRefs.current[idx] = el
                  }}
                  id={`${listboxId}-opt-${idx}`}
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setHighlightedBoth(idx)}
                  onClick={() => commit(idx)}
                  className="flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm cursor-pointer text-gray-100"
                  style={{ backgroundColor: isHighlighted ? 'rgba(255,255,255,0.09)' : 'transparent' }}
                >
                  <span>{o.label}</span>
                  {isSelected && (
                    <svg aria-hidden="true" viewBox="0 0 16 16" style={{ width: 14, height: 14, flexShrink: 0, color: accent ?? '#3987e5' }}>
                      <path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </div>
              )
            })}
          </div>,
          document.body,
        )}
    </span>
  )
}
