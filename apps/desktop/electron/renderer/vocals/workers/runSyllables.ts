import { runWorker } from '../analysis/task'
import { readExpression } from '../../../../src/library/score/expression'
import type { Phrasing } from '../../../../src/library/score/phrasing'
import SyllableWorker from './syllables.worker?worker&inline'
import { applyGroups, type Group, type SyllableTask } from './syllables'

export function runSyllables(
  sheet: Record<string, unknown>,
  notes: Phrasing,
  voice: Int16Array,
  signal: AbortSignal,
) {
  const { bpm, expression } = sheet
  signal.throwIfAborted()
  if (typeof bpm !== 'number' || bpm < 60 || bpm > 200)
    throw new Error('拆合复核适用于每分钟 60 至 200 拍的曲谱。')
  const curves =
    Array.isArray(expression) && expression.length === notes.length
      ? expression.map((raw, i) => readExpression(raw, notes[i]![1] - notes[i]![0]))
      : []
  if (!curves.some((c) => c?.step === 0.01 && c.brightness))
    throw new Error('需要带 10 毫秒人声表情曲线的谱，请用人声分轨导入。')
  const task: SyllableTask = { pcm: voice.slice().buffer, notes, curves, bpm }
  return runWorker(
    () => new SyllableWorker(),
    task,
    task.pcm,
    signal,
    '未能完成拆合复核，请检查曲谱后重试。',
    (data): Group[] => {
      if (
        !Array.isArray(data) ||
        data.length > notes.length ||
        data.some((item) => item.kind !== 'syllables')
      )
        throw new Error()
      applyGroups({ notes, curves }, data)
      return data
    },
  )
}
