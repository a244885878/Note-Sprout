import { expect, test } from 'vitest'
import { splitVowels } from '../../../src/importer/vocal/vowelBoundary'
import { readExpression } from '../../../src/library/score/expression'
import type { Phrasing } from '../../../src/library/score/phrasing'

// 两个连续的有声音，元音改变但音量几乎不变。模拟被合成一个长音的情况。
function pair(key = 57, change = 0, mode: 'vowel' | 'steady' | 'tail' | 'noise' = 'vowel') {
  const pcm = new Int16Array(22050)
  const notes: Phrasing = [
    [0, 200, key, 70],
    [200, 600, key, 80],
    [600, 800, key, 72],
  ]
  let position = 0
  for (let i = 0; i < pcm.length; ++i) {
    const second = i >= 8820
    position += (Math.PI * 2 * 440 * 2 ** ((key + (second ? change : 0) - 69) / 12)) / 22050
    const color = second && mode !== 'steady' ? 0.7 : 0.05
    const voice = Math.sin(position) + color * Math.sin(5 * position)
    const hiss = Math.sin(i * i * 1.357)
    const level = second && mode === 'tail' ? 0.25 : 1
    pcm[i] = 4000 * (second && mode === 'noise' ? hiss : voice) * level
  }
  const curve = {
    step: 0.01,
    cents: Array.from({ length: 40 }, (_, i) => (i >= 20 ? 100 * change : 0)),
    brightness: Array.from({ length: 40 }, (_, i) => (i >= 20 ? 85 : 15)),
    levels: Array(40).fill(0.9),
    pianoDipDb: 4,
    pianoAccentDb: 1,
    backingDb: -22,
  }
  return { pcm: pcm.buffer, notes, curve, expression: [null, curve, null] }
}

test.each([54, 57, 62])('持续元音在拍内换字时轻带第二键，移调到 %i 后仍能识别', (key) => {
  const { pcm, notes, expression, curve } = pair(key)
  const out = splitVowels(pcm, notes, expression, 150)
  expect(out.notes).toHaveLength(4)
  const [, end, first, accent] = out.notes[1]!
  const [again, stop, second, light] = out.notes[2]!
  expect(Math.abs(again - 400)).toBeLessThanOrEqual(10)
  expect([end, stop, first, second]).toEqual([again - 7, 600, key, key])
  expect(light).toBeLessThan(accent)
  const a = readExpression(out.curves[1], end - 200)!
  const b = readExpression(out.curves[2], stop - again)!
  expect([...a.brightness!, ...b.brightness!]).toEqual(curve.brightness)
  expect([a.pianoDipDb, b.pianoDipDb, b.pianoAccentDb]).toEqual([0, 4, undefined])
  expect(notes[1]).toEqual([200, 600, key, 80])
  expect(curve.cents).toHaveLength(40)
})

test('两个可靠音高离开原键时保留换键和各自的音高曲线', () => {
  const { pcm, notes, expression, curve } = pair(54, 3)
  notes[1]![2] = 56
  notes[2]![2] = 57
  curve.cents = curve.cents.map((v) => v - 200)
  const out = splitVowels(pcm, notes, expression, 150)
  expect(out.notes.map((n) => n[2])).toEqual([54, 54, 57, 57])
  for (const i of [1, 2]) {
    const [a, b] = out.notes[i]!
    const c = readExpression(out.curves[i], b - a)!
    expect(c.cents[5]).toBe(0)
  }
})

test('保持原长音、齿音、句尾减弱、慢句和不可靠曲线，不机械补拍', () => {
  for (const mode of ['steady', 'tail', 'noise'] as const) {
    const { pcm, notes, expression } = pair(57, 0, mode)
    expect(splitVowels(pcm, notes, expression, 150).notes).toEqual(notes)
  }
  const { pcm, notes, expression, curve } = pair()
  expect(splitVowels(pcm, notes, expression, 75).notes).toEqual(notes)
  expect(splitVowels(pcm, notes, [null, null, null], 150).notes).toEqual(notes)
  curve.cents.fill(200)
  expect(splitVowels(pcm, notes, expression, 150).notes).toEqual(notes)
  curve.cents.fill(0)
  notes[2]![0] += 100
  expect(splitVowels(pcm, notes, expression, 150).notes).toEqual(notes)
})

test.each([11, 12, 13, 19])('后半只剩高 %i 半音的声部时，不在旧键多敲一下', (shift) => {
  const { pcm, notes, expression, curve } = pair(57, shift)
  curve.cents.fill(0)
  expect(splitVowels(pcm, notes, expression, 150).notes).toEqual(notes)
})

test('主唱一直不变、只有另一个声部中途加入时不重复敲键', () => {
  const { pcm, notes, expression, curve } = pair(57, 0, 'steady')
  curve.brightness.fill(15)
  const audio = new Int16Array(pcm)
  for (let i = 8820; i < audio.length; i++) {
    const x = (2 * Math.PI * 220 * 2 ** (14 / 12) * i) / 22050
    audio[i]! += 2200 * (Math.sin(x) + 0.5 * Math.sin(x * 2) + 0.35 * Math.sin(x * 3))
  }
  expect(splitVowels(pcm, notes, expression, 150).notes).toEqual(notes)
})
