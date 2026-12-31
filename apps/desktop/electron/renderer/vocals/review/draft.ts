import { buildSong } from '../../../../src/importer/files/definition'
import { readPhrasing, type Phrasing } from '../../../../src/library/score/phrasing'
import { revisedScore, type Source, type Item } from '../analysis/changes'
import { pitchGrid } from '../analysis/pitch'

export const subjects = {
  boundary: '音符交界',
  pitch: '音高',
  layers: '叠唱',
  syllables: '拆音合音',
}
export type Mode = keyof typeof subjects
export const modes = Object.keys(subjects) as Mode[]
type ScoreView = { source: Source; notes: Phrasing }
type Step = ScoreView & { mode: Mode; count: number }
export type Draft = ScoreView & {
  history: Step[]
  backing?: Blob
  samples?: DataView
  voice: Int16Array
}

// 只记录之前的谱面快照。所有轮次共用同一份音频，不把中间版本写入曲库。
export function append(draft: Draft, selected: Item[]): Draft {
  const { source, notes, voice, backing, samples, history } = draft
  const mode = selected[0]?.kind
  if (!mode || history.some((s) => s.mode === mode) || selected.some((item) => item.kind !== mode))
    throw new Error('请选择本轮尚未加入草稿的调整。')
  const data = revisedScore(source.data, notes, selected, source.song.title, !!backing)
  const next = readPhrasing(data.sheet.phrasing, 360)!
  const song = buildSong(data, source.id)
  return {
    source: { ...source, data, song },
    notes: next,
    voice,
    backing,
    samples,
    history: [...history, { source, notes, mode, count: selected.length }],
  }
}
export function undo(draft: Draft): Draft | undefined {
  const last = draft.history.at(-1)
  if (!last || draft.history.length === 1) return
  return { ...draft, source: last.source, notes: last.notes, history: draft.history.slice(0, -1) }
}

// 只对音高或叠唱这一步的前后快照做投影。拆合会改变索引，不能用最终下标反查旧谱。
export function matchedGrid(draft: Draft) {
  const sheet = draft.source.data.sheet
  let sections = sheet.sections
  for (const [i, step] of draft.history.entries()) {
    if (step.mode !== 'pitch' && step.mode !== 'layers') continue
    sections = pitchGrid(
      { ...sheet, sections },
      step.notes,
      draft.history[i + 1]?.notes ?? draft.notes,
    ).sections
  }
  let count = 0
  if (sections !== sheet.sections && Array.isArray(sections) && Array.isArray(sheet.sections)) {
    for (const [i, section] of sections.entries()) {
      for (const [j, bar] of section.bars.entries()) {
        if (!Array.isArray(bar.pitches)) continue
        const before = sheet.sections[i].bars[j].pitches
        count += bar.pitches.filter((n: unknown, k: number) => n !== before[k]).length
      }
    }
  }
  return { sections, count }
}
export function summary(draft: Draft) {
  return draft.history.map((step) => subjects[step.mode] + ' ' + step.count + ' 处').join('、')
}
