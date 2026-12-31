import type { Phrasing } from '../../../../../src/library/score/phrasing'
import { analysisRate } from '../../../../../src/transcribe/pitch/pitch'
import { analysisVersion } from '../../../../../src/transcribe/pipeline/version'
import { scoreSections, type Stems } from '../../../../../src/transcribe/pipeline/vocalScore'
import { pickingPattern } from '../../../../../src/transcribe/instrument/picking'
import { pulse } from '../../../../../src/transcribe/rhythm/pulse'
import { arrangeMeasured } from '../../../singing/analysis/ensemble'

// 另行排版。原始时值只投影到网格，和弦、节拍和拨弦不参与主唱定谱。
export function layout(stems: Stems, notes: Phrasing, length: number) {
  const { voice, rhythm, bass, harmony } = stems
  // 伴奏按相邻两点缩成一帧，奇数个源采样时，8 kHz 声部可能多留一个采样。
  const min = Math.floor((2 * length * analysisRate) / 44100)
  const max = Math.floor(((2 * length + 1) * analysisRate) / 44100)
  if (
    voice.length < min ||
    voice.length > max ||
    [voice, rhythm, bass, harmony].some(
      (x) => x.length !== voice.length || !x.every(Number.isFinite),
    )
  )
    throw new Error('分轨声部未正确对齐')
  const bpm = pulse(rhythm) || pulse(voice) || 100
  const step = 30 / bpm
  const count = Math.ceil(voice.length / analysisRate / (8 * step))
  const patterns = pickingPattern(bass, harmony, step, count)
  const events = notes.map(([begin, end, midi, velocity]) => ({
    start: begin / 1000,
    end: end / 1000,
    midi,
    velocity,
  }))
  const sections = scoreSections(stems, bpm, events, patterns, false)
  const ensemble = arrangeMeasured({ bpm, sections }, stems)
  return { bpm, sections, vocalAnalysis: analysisVersion, ...ensemble }
}
