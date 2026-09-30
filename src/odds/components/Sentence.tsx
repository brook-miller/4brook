// The /odds/ input sentence ("editorial chips and popovers"): renders `buildSentenceParts()`'s output
// as one large, hero-scale sentence (text parts as plain spans, slot parts
// as `Chip`s - see Chip.tsx for the popover/keyboard model). Font-size is a
// fluid `clamp()` set via inline style rather than Tailwind's text-xl/2xl/3xl
// - those three exact classes don't appear anywhere else in the compiled
// codebase yet (checked before writing this), so as genuinely-new-to-the-
// project classes introduced only in this brand-new file they'd be exposed
// to DESIGN.md's dev-server rescan trap. `clamp()` also means one rule
// covers the whole "~text-xl mobile -> ~text-2xl/3xl desktop" requirement
// without needing sm:/md: breakpoints at all.

import type { SentencePart, SentenceSlotPart } from '../sentence/phrases.ts'
import { Chip } from './Chip.tsx'

interface SentenceProps {
  parts: SentencePart[]
  yearsGainedById: Partial<Record<string, number>>
  onChange: (slot: SentenceSlotPart, value: string) => void
}

function startsWithPunctuation(part: SentencePart | undefined): boolean {
  return part?.type === 'text' && /^[.,;:]/.test(part.text)
}

export function Sentence({ parts, yearsGainedById, onChange }: SentenceProps) {
  return (
    <p
      className="text-gray-100"
      style={{ fontSize: 'clamp(1.25rem, 1.05rem + 1.2vw, 1.875rem)', lineHeight: 1.55, fontWeight: 500 }}
    >
      {parts.map((part, i) =>
        part.type === 'text' ? (
          <span key={i}>{part.text}</span>
        ) : (
          <Chip
            key={part.id}
            slot={part}
            yearsGained={yearsGainedById[part.id]}
            onChange={(value) => onChange(part, value)}
            beforePunctuation={startsWithPunctuation(parts[i + 1])}
          />
        ),
      )}
    </p>
  )
}
