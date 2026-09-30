// Single import point for the model the app renders. `model.json` (built by
// odds/pipeline/build_model.py) is bundled like any other static import.
// mockModel.ts stays in the tree even with real data wired in - it's what
// engine.selfcheck.ts runs against. To fall back to it, swap the export below.
//
//   import { mockModel } from './mockModel.ts'
//   export const model: OddsModel = mockModel

import type { OddsModel } from '../model/types.ts'
import realModel from './model.json'

// `as unknown as OddsModel`: the pipeline's model.json is still catching up to
// a couple of contract additions (e.g. `notSureCorrection`), which the engine
// treats as optional-with-a-safe-default (missing key = no correction), so this
// isn't gated on the JSON matching the type exactly at the field level.
export const model: OddsModel = realModel as unknown as OddsModel
