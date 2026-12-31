import {
  vocalScore as basicScore,
  type Stems,
} from '../../../../src/transcribe/pipeline/vocalScore'
import { accents, drums } from './attacks'
import { bassLine } from './bass'
import { marks } from './harmonic'
import { playAlong } from './playAlong'
export {
  draft,
  instrumentalScore,
  type Stems,
} from '../../../../src/transcribe/pipeline/vocalScore'

type Sheet = ReturnType<typeof basicScore>

export function calibrate(
  sheet: Sheet,
  stems: Stems,
): Sheet | (Sheet & NonNullable<ReturnType<typeof arrangeMeasured>>) {
  if (!stems.detected) return sheet
  const measured = arrangeMeasured(sheet, stems)
  if (!measured) return sheet
  return { ...sheet, ...measured }
}

// 两代引擎在各自完成音高核验后，使用同一套小节和伴奏测量。
export function arrangeMeasured(sheet: Pick<Sheet, 'bpm' | 'sections'>, stems: Stems) {
  const { bass, harmony, rhythm, voice } = stems
  if (
    stems.isolatedChords ||
    bass === harmony ||
    rhythm === harmony ||
    rhythm === bass ||
    !voice.length ||
    ![bass, harmony, rhythm].every((x) => x.length === voice.length && x.every(Number.isFinite))
  )
    return
  const step = 30000 / sheet.bpm
  const duration = Math.floor(voice.length / 8)
  const sections = sheet.sections.map((part) => ({
    ...part,
    bars: part.bars.map((row) => ({ ...row })),
  }))
  const bars = sections.flatMap((s) => s.bars)
  if (!bars.length || !bars.some((b) => b.pattern === 'loop')) return
  const low = bassLine(bass)
  const beat = drums(rhythm)
  const upper = accents(harmony)
  if (!low.length && upper.reference < 0.003) return
  const grid = marks(8 * bars.length, step, harmony, low, beat, upper)
  const { chord, hand } = playAlong(bars, grid, step, duration, harmony)
  if (!hand.length) return
  const accompaniment = {
    bpm: sheet.bpm,
    symbols: bars.map((bar) => bar.symbol),
    hand,
    chord,
    bass: low,
    beat,
  }
  return { sections, accompanimentVersion: 1, accompaniment }
}

export function vocalScore(...args: Parameters<typeof basicScore>) {
  const sheet = basicScore(...args)
  return calibrate(sheet, args[0])
}
