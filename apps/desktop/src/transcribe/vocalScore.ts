import { backingLevel, dynamics, shapeGlides } from './dynamics'
import { pianoAccents } from './pianoAccents'
import { settleVowels } from './nuclei'
import { layeredEntries } from './articulation'
import { analysisVersion, instrumentalVersion } from './version'
import { contour } from './contour'
import { vocalLine } from './vocals'
import { centerSyllables, repeatedKeys } from './repetition'
import {
  alignAttacks,
  alignLinkedOnsets,
  alignVowelOnsets,
  clearEchoes,
  settleRhythm,
  restorePhrases,
} from './rhythm'
import { syllables } from './syllables'
import { sustain } from './sustain'
import type { Played } from './principal'
import type { Phrasing } from '../library/phrasing'
import { analysisRate, type Onset } from './pitch'
import { instrumentalBars, introLine, preludeBars } from './intro'
import { followPicking, phraseEndings, pickingPattern } from './picking'
import { pulse } from './pulse'
import { harmonyAt, resolveInversion, tonalPrior } from './harmony'
import { voicings, type Chord } from '../library/arrangement'
export type Stems = {
  voice: Float32Array
  tempo?: number
  isolatedChords?: [Chord, Chord][]
  detected?: Float32Array
  voiceModel?: Uint8Array
  harmonyModel?: Uint8Array
  rhythm: Float32Array
  bass: Float32Array
  harmony: Float32Array
}

function trace(voice: Float32Array, detected: Float32Array | undefined, bpm: number) {
  const { notes: raw, pitch, levels } = vocalLine(voice, detected)
  const onsets = detected
    ? restorePhrases(
        clearEchoes(syllables(raw, pitch, levels, detected, bpm, voice), levels, detected),
        bpm,
        voice,
        levels,
        pitch,
      )
    : raw
  if (detected) settleRhythm(onsets, bpm, pitch)
  const keys = detected
    ? centerSyllables(repeatedKeys(onsets, bpm, voice, levels, pitch), bpm, pitch, levels, detected)
    : onsets
  if (detected) layeredEntries(keys, pitch, levels, detected, voice, bpm)
  const line = detected ? sustain(keys, bpm, voice, levels, pitch, detected) : keys
  if (detected) alignAttacks(line, levels, pitch, detected)
  return { line, levels, pitch, voice, detected, bpm }
}

export function draft({ voice, rhythm, detected, tempo }: Stems) {
  return trace(voice, detected, tempo || pulse(rhythm) || pulse(voice) || 100)
}

export function sing(voice: Float32Array, detected?: Float32Array, bpm = 120) {
  return render(trace(voice, detected, bpm))
}

function render(
  { line, levels, pitch, voice, detected, bpm }: ReturnType<typeof trace>,
  strong?: (t: number) => boolean,
  offset = 0,
  voiceModel?: Uint8Array,
) {
  const expression: ReturnType<typeof contour>[] = []
  const settled = detected
    ? settleVowels(line, bpm, voice, levels, pitch, detected, voiceModel)
    : line
  if (detected) alignVowelOnsets(settled, levels, pitch, detected)
  function loudness(note: Onset) {
    const start = Math.round(note.start * analysisRate),
      end = Math.round(note.end * analysisRate)
    let energy = 0
    for (let k = start; k < end; k++) energy += voice[k]! ** 2
    return Math.sqrt(energy / (end - start))
  }
  const notes = settled.map((note) => {
    const rms = loudness(note)
    expression.push(contour(note, pitch, levels, rms, voice))
    const velocity = Math.min(112, Math.round(19 + 167 * Math.sqrt(rms)))
    return { ...note, velocity }
  })
  if (detected) {
    dynamics(notes, bpm, offset, strong, levels)
    shapeGlides(notes, expression, bpm, { voice, levels, detected })
    // 乐句轻重和滑音由原唱决定。校正落键后仅重采样受影响的表情曲线，
    // 不让几十毫秒的变化触发重新分句或丢失连奏的余音补偿。
    if (voiceModel) {
      alignLinkedOnsets(notes, voiceModel, voice, detected, levels)
      notes.forEach((n, i) => {
        if (n.start !== settled[i]!.start || n.end !== settled[i]!.end)
          Object.assign(expression[i]!, contour(n, pitch, levels, loudness(n), voice))
      })
    }
  }
  if (!notes.length) throw new Error('没有找到清晰的人声，请选择独奏模式或更换文件。')
  // 谱面保持八分音符精度，示范另存原唱的毫秒时间，含切分、弱起及跨小节长音。
  const phrasing: Phrasing = notes.map((n) => [
    Math.round(n.start * 1000),
    Math.round(n.end * 1000),
    n.midi,
    n.velocity,
  ])
  return { notes, phrasing, expression }
}
export function vocalScore(stems: Stems, take = draft(stems)) {
  const { voice, rhythm, bass, harmony, detected, voiceModel } = stems
  const { bpm } = take
  const step = 30 / bpm
  const count = Math.ceil(voice.length / analysisRate / (8 * step))
  const patterns = pickingPattern(bass, harmony, step, count)
  const { notes, phrasing, expression } = render(
    take,
    (t) => patterns?.lines[Math.floor(t / (step * 8))]?.chorus ?? false,
    patterns?.offset,
    voiceModel,
  )
  if (detected) {
    const level = backingLevel([rhythm, bass, harmony])
    notes.forEach((n, i) => {
      expression[i]!.backingDb = level(n.start)
    })
    pianoAccents(notes, expression, voice)
  }
  return {
    bpm,
    sections: scoreSections(stems, bpm, notes, patterns, false),
    phrasing,
    expression,
    // 只有模型确实运行后才记为新版。网络中断时保留可演奏的基础谱，日后可再分析。
    vocalAnalysis: detected ? analysisVersion : 'periodic',
  }
}

// 器乐主奏保留检测出的原始毫秒位置和力度。没有人声曲线，不经过元音、滑音
// 和换气处理。和声及可弹奏的伴奏谱仍使用分出的低音、和弦与鼓点。
export function instrumentalScore(stems: Stems, bpm: number, notes: Played[]) {
  const step = 30 / bpm
  const count = Math.ceil(stems.harmony.length / analysisRate / (8 * step))
  const patterns = pickingPattern(stems.bass, stems.harmony, step, count)
  const phrasing: Phrasing = notes.map((n) => [
    Math.round(n.start * 1000),
    Math.round(n.end * 1000),
    n.midi,
    n.velocity,
  ])
  return {
    bpm,
    sections: scoreSections(stems, bpm, notes, patterns, true),
    phrasing,
    instrumental: true as const,
    instrumentalAnalysis: instrumentalVersion,
  }
}

function scoreSections(
  stems: Stems,
  bpm: number,
  notes: Played[],
  patterns: ReturnType<typeof pickingPattern>,
  instrumental: boolean,
) {
  const { voice, bass, harmony, isolatedChords } = stems
  const step = 30 / bpm
  const count = Math.ceil(voice.length / analysisRate / (8 * step))
  const bars = []
  const roots: number[] = []
  const offset = patterns?.offset ?? 0
  const priorKey = tonalPrior(notes)
  const opening = patterns && !instrumental ? preludeBars(voice, notes, step) : 0
  let prior: (typeof notes)[number] | undefined,
    last: Chord = 'C',
    head = 0
  for (let i = 0; i < count; i++) {
    const pitches: (number | null)[] = [],
      strengths: number[] = []
    const strum = patterns?.lines[i]?.strum
    const chorus = patterns?.lines[i]?.chorus ?? false
    // 先找整小节的和弦。尾部低音消失时让和声自然延续，避免将吉他残响
    // 或下小节的预备音误认成另一次换和弦。
    const start = i * 8
    const downbeat = start + offset
    const sounding = (j: number) => !strum || strum.slice(j, j + 4).some((n) => n > 0)
    const whole: Chord =
      sounding(0) || sounding(4)
        ? harmonyAt(bass, harmony, downbeat * step, (downbeat + 8) * step, last, priorKey)
        : last
    // 旧曲库保留了原来分轨分析出的两个半小节。混合伴奏中还有底鼓，
    // 不能让它重写原有低音走向，尤其是后半小节才换的和弦。
    const old = isolatedChords?.[i]
    const left: Chord =
      old?.[0] ??
      (!sounding(0)
        ? whole
        : harmonyAt(bass, harmony, downbeat * step, (downbeat + 4) * step, whole, priorKey, true))
    const right: Chord =
      old?.[1] ??
      (!sounding(4) || patterns?.lines[i]?.fade
        ? left
        : harmonyAt(
            bass,
            harmony,
            (downbeat + 4) * step,
            (downbeat + 8) * step,
            whole,
            priorKey,
            true,
          ))
    last = instrumental
      ? right
      : resolveInversion(left, right, harmony, (downbeat + 4) * step, (downbeat + 8) * step)
    for (let j = 0; j < 8; j++) {
      const time = (i * 8 + j) * step
      while (head < notes.length && notes[head]!.end <= time) head++
      let winner: (typeof notes)[number] | undefined,
        best = Math.min(0.047, step * 0.2)
      for (let k = head; k < notes.length && notes[k]!.start < time + step; k++) {
        const note = notes[k]!
        const overlap = Math.min(time + step, note.end) - Math.max(time, note.start)
        if (overlap > best) {
          best = overlap
          winner = note
        }
      }
      if (j && winner === prior) {
        pitches.push(null)
        continue
      }
      pitches.push(winner?.midi ?? 0)
      strengths.push(winner?.velocity ?? 1)
      prior = winner
    }
    roots.push(voicings[left][0])
    bars.push({
      pitches,
      strengths,
      strum,
      carry: undefined as number | undefined,
      pattern: (strum ? 'loop' : undefined) as 'loop' | number[] | undefined,
      chorus,
      beatOffset: offset,
      symbol: left === last ? left : left + '/' + last,
    })
  }
  const labels = instrumental
    ? Array<string>(count).fill('')
    : instrumentalBars(
        voice,
        step,
        bars.map((b) => b.symbol),
        opening,
      )
  if (patterns) {
    for (let start = 0; start < count;) {
      let end = start + 1
      while (end < count && labels[start] === labels[end]) end++
      if (labels[start]) {
        const phrase = introLine(
          harmony,
          notes,
          step,
          end - start,
          priorKey,
          start,
          {
            bass,
            offset,
            roots: roots.slice(start, end),
          },
          stems.harmonyModel,
          voice,
        )
        const hasMelody = phrase.some((line) => line.strum.some((v) => v > 0))
        for (const [i, line] of phrase.entries()) {
          const bar = bars[start + i]!
          bar.chorus = false
          // 一旦识别出旋律，整段里的空小节也是休止，不能突然换回和弦循环。
          if (hasMelody) Object.assign(bar, line)
        }
      }
      start = end
    }
    phraseEndings(
      bars,
      notes,
      step,
      offset,
      patterns.lines.map((line) => line.fourth),
    )
    followPicking(bars, patterns)
    // 起拍偏移量不改变每个和弦占用的拍数。末音经过小节线后让它自然延续。
    for (const bar of bars) if (bar.pattern === 'loop') bar.carry = offset
    // 尾部空白保留原来的时长。结束在最后一个有伴奏的小节，不在静音中再添音。
    const lastBar = bars
      .slice()
      .reverse()
      .find((bar) => bar.strum?.some((n) => n > 0))
    if (lastBar?.pattern === 'loop' && lastBar.strum) {
      const index = lastBar.strum.findIndex((v) => v > 0)
      lastBar.strum.fill(-1, index + 1)
    }
  }
  // 按织体分段，为剩余小节预留足够的段落，保持曲谱协议的 32 段上限。
  const sections = []
  for (let start = 0; start < count;) {
    const chorus = bars[start]!.chorus
    let end = start + 1
    while (
      end < count &&
      end - start < 64 &&
      ((labels[end] === labels[start] && bars[end]!.chorus === chorus) ||
        sections.length + 1 + Math.ceil((count - end) / 64) >= 32)
    )
      end++
    sections.push({
      name: labels[start] || (chorus ? '强奏段' : '主段'),
      chorus,
      bars: bars.slice(start, end),
    })
    start = end
  }
  return sections
}
