import { expect, it } from 'vitest'
import { keyboardMap } from '@notesprout/music-theory'
import { compileScore } from '../../../src/library/score/score'
import { scoreTarget } from '../../../src/piano/session/session'
import {
  code,
  controls,
  demoRange,
  easyRows,
  keyRow,
  layoutScore,
  maxRange,
  minRange,
  resolveKey,
} from '../../../electron/renderer/keys/mapping'

it('保留专业指法的全部键位，简易布局四行连续覆盖 48 个半音', () => {
  for (let octave = minRange; octave <= 3; octave++)
    expect(keyRow('pro', octave)).toEqual(keyboardMap(octave))
  const row = keyRow('easy', 0)
  expect(row.map((k) => k.midi)).toEqual(Array.from({ length: 48 }, (_, i) => 48 + i))
  expect(
    row
      .filter((k) => !k.black)
      .map((k) => k.label)
      .join(''),
  ).toBe(easyRows.join(''))
  expect(row.filter((k) => k.black)).toHaveLength(20)
  for (const keys of easyRows) {
    for (const [i, key] of Array.from(keys).entries()) {
      const id = code(key)
      expect(resolveKey('easy', id, false)).toEqual({ source: id })
      expect(resolveKey('easy', id, true)).toEqual({
        source: [2, 6].includes(i) ? id : 'Shift+' + id,
      })
    }
  }
  expect(resolveKey('easy', 'Numpad1', false)).toBeNull()
})

it('控制键不占音符，音域两端不把越界按键夹到相邻音上', () => {
  for (const layout of ['easy', 'pro'] as const) {
    const covered = new Set<number>()
    const hotkeys = Object.values(controls[layout]).map(code)
    for (let octave = minRange; octave <= maxRange(layout); octave++) {
      const row = keyRow(layout, octave)
      expect(new Set(row.map((k) => k.code)).size).toBe(row.length)
      expect(row.every((k) => !hotkeys.includes(k.code))).toBe(true)
      for (const k of row) {
        covered.add(k.midi)
        expect(k.midi).toBeGreaterThanOrEqual(21)
        expect(k.midi).toBeLessThanOrEqual(108)
      }
    }
    expect(covered.size).toBe(88)
    expect(keyRow(layout, minRange)[0]).toMatchObject({ midi: 21, label: 'N' })
    expect(keyRow(layout, maxRange(layout)).at(-1)).toMatchObject({
      midi: 108,
      label: layout === 'pro' ? 'I' : '1',
    })
    expect(() => keyRow(layout, minRange - 1)).toThrow()
    expect(() => keyRow(layout, maxRange(layout) + 1)).toThrow()
    expect(hotkeys.map((k) => resolveKey(layout, k, false)?.delta)).toEqual([-1, 0, 1])
  }
})

it('更换键盘只调整指法，保留歌词所用小节与节拍、实际音高、力度和原始谱', () => {
  const original = compileScore(
    [
      [
        [60, 61, 0, 63, 72, 84, 95, 108],
        [76, 75, 50, 55, 60, 80, 85, 72],
      ],
      [
        [21, null, 33, null, 45, null, 57, null],
        [70, 71, 72, 73],
      ],
    ],
    120,
  )
  const copy = JSON.stringify(original)
  const projected = layoutScore(original, 'easy', 0)
  expect(projected.notes.slice(0, 2).map((n) => n.key.label)).toEqual(['A', '⇧A'])
  expect(projected.nextNote(1)).toBe(projected.measures[0]![3])
  expect(projected.notes[7]?.key).toMatchObject({ midi: 108, label: '1' })
  expect(projected.notes[8]?.key).toMatchObject({ midi: 21, label: 'N' })
  for (const n of projected.notes) {
    const old = original.notes[n.index]!
    expect(n).toMatchObject({
      velocity: old.velocity,
      start: old.start,
      seconds: old.seconds,
      measure: old.measure,
      key: { midi: old.key.midi },
    })
    if (n.rest) continue
    expect(keyRow('easy', n.octave).find((k) => k.code === n.key.code)?.midi).toBe(n.key.midi)
    expect(demoRange(projected, n.key.midi, n.octave)?.keys.get(n.key.midi)?.midi).toBe(n.key.midi)
  }
  const perform = { mode: 'perform' as const, index: 1, countIn: 0 }
  expect(scoreTarget(perform, 'Shift+KeyA', projected)?.key.midi).toBe(61)
  expect(scoreTarget(perform, 'KeyA', projected)).toBeUndefined()
  expect(JSON.stringify(original)).toBe(copy)
  expect(layoutScore(original, 'pro', 0)).toBe(original)
})
