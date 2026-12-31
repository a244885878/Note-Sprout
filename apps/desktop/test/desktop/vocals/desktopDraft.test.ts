import { expect, it } from 'vitest'
import { buildSong } from '../../../src/importer/files/definition'
import {
  append,
  matchedGrid,
  summary,
  undo,
  type Draft,
} from '../../../electron/renderer/vocals/review/draft'
import { type Score } from '../../../electron/renderer/vocals/analysis/changes'
import { pitches } from '../../../electron/renderer/vocals/analysis/pitch'
import { groups } from '../../../electron/renderer/vocals/workers/syllables'
import { curves } from '../../band/recordingFixture'
import type { Phrasing } from '../../../src/library/score/phrasing'

function initial(): Draft {
  const notes: Phrasing = [
    [0, 500, 69, 72],
    [500, 1000, 68, 70],
    [1000, 1500, 69, 60],
  ]
  const data: Score = {
    format: 'JSON',
    author: '音芽',
    title: '草稿检查',
    sheet: {
      bpm: 120,
      phrasing: notes,
      sections: [
        {
          name: '一',
          bars: [
            {
              symbol: 'C',
              pitches: [69, null, 68, null, 69, null, 0, null],
              strengths: [73, 75, 60, 1],
            },
          ],
        },
      ],
      expression: curves(notes),
    },
  }
  return {
    source: { id: 'local', data, revision: 1, raw: '', song: buildSong(data) },
    notes,
    voice: new Int16Array(44100),
    samples: new DataView(new ArrayBuffer(8)),
    backing: new Blob(['test']),
    history: [],
  }
}
function split(view: Draft) {
  const notes: Phrasing = [[0, 233, 69, 72], [240, 500, 69, 65], ...view.notes.slice(1)]
  return groups(view.notes, { notes, curves: curves(notes) })
}
function tune(view: Draft) {
  const changes = view.notes.flatMap((n) => [n[2], 69, 6900, 995])
  return pitches(view.notes, new Int32Array(changes)).filter((n) => n.key !== n.target)
}
it('前一步改变音数后仍按正确下标换键和同步练习谱', () => {
  const original = initial()
  const a = append(original, split(original))
  const b = append(a, tune(a))
  expect(summary(b)).toBe('拆音合音 1 处、音高 1 处')
  expect(b.notes.map((n) => n[2])).toEqual([69, 69, 69, 69])
  expect(b.source.song.solo.demo?.map((n) => n.midi)).toEqual([69, 69, 69, 69])
  const grid = matchedGrid(b)
  expect(grid.count).toBe(1)
  expect(grid.sections).toMatchObject([
    { bars: [{ pitches: [69, null, 69, null, 69, null, 0, null] }] },
  ])
  expect(original.notes.map((n) => n[2])).toEqual([69, 68, 69])
  expect(b.source.revision).toBe(1)
  expect(b.voice).toBe(original.voice)
  expect(b.backing).toBe(original.backing)
  expect(b.samples).toBe(original.samples)
})
it('撤回恢复上一步快照，最后一步撤回后释放草稿', () => {
  const base = initial()
  const a = append(base, tune(base)),
    b = append(a, split(a))
  expect(undo(b)?.source).toBe(a.source)
  expect(undo(b)?.notes).toBe(a.notes)
  expect(undo(a)).toBeUndefined()
  expect(undo(base)).toBeUndefined()
})
it('拒绝空步骤、重复类别和交叉混用旧下标', () => {
  const base = initial()
  const a = append(base, split(base))
  expect(() => append(a, split(base))).toThrow()
  expect(() => append(base, [])).toThrow()
  expect(() => append(base, [...tune(base), ...split(base)])).toThrow()
  expect(() => append(a, tune(base))).toThrow()
})
