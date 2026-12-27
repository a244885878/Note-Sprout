import { expect, test } from 'vitest'
import { readExpression } from '../src/library/expression'
import { readPhrasing, type Phrasing } from '../src/library/phrasing'
import { checkVocalTurns, vocalTurns } from '../src/importer/vocalTurns'

const signal = new AbortController().signal

// 只有可控的基频、泛音和包络。相同的谱可以对应连滑、另一次发声或收尾。
function voice(
  pitch: (ms: number) => number,
  level: (ms: number) => number = () => 0.3,
  bright: (ms: number) => number = () => 0.12,
) {
  const bytes = new ArrayBuffer(44100)
  const pcm = new DataView(bytes)
  let phase = 0
  for (let i = 0; i < 22050; ++i) {
    const t = i / 22.05
    phase += 2 * Math.PI * (440 / 22050) * 2 ** ((pitch(t) - 69) / 12)
    pcm.setInt16(
      i * 2,
      Math.round(32767 * level(t) * (Math.sin(phase) + bright(t) * Math.sin(phase * 4))),
      true,
    )
  }
  return bytes
}

const glide = (t: number) => 60 + Math.max(0, Math.min(1, (t - 186) / 130))
const notes: Phrasing = [
  [100, 245, 60, 72],
  [250, 518, 61, 67],
]
function curves(rows: Phrasing) {
  return rows.map(([s, e]) => {
    const n = Math.ceil((e - s) / 10)
    return {
      step: 0.01,
      levels: Array<number>(n).fill(1),
      brightness: Array<number>(n).fill(45),
      cents: Array<number>(n).fill(0),
      backingDb: -24,
      pianoDipDb: 0,
      pianoBalanceDb: 1,
    }
  })
}

function aligned(track: Awaited<ReturnType<typeof vocalTurns>>) {
  expect(readPhrasing(track.notes, 1)).toEqual(track.notes)
  expect(track.curves).toHaveLength(track.notes.length)
  track.notes.forEach(([a, b], i) =>
    expect(readExpression(track.curves[i], b - a)?.brightness).toHaveLength(
      Math.ceil((b - a) / 10),
    ),
  )
}

test('同一元音轻滑入落点只触键一次，保留相对新键的滑音和首尾时间', async () => {
  const x = curves(notes)
  const before = structuredClone(x)
  expect(checkVocalTurns(notes, x, 150)).toBe(true)
  const result = await vocalTurns(voice(glide), notes, x, 150, signal)
  expect(result.notes).toEqual([[100, 518, 61, 70]])
  expect(result.curves[0]).toMatchObject({
    cents: [...Array(15).fill(-100), ...Array(27).fill(0)],
    pianoBalanceDb: 1,
  })
  aligned(result)
  expect(x).toEqual(before)
})

test('半音间有换气、另一次发声、陡跳或高八度谐波时保留原谱', async () => {
  const x = curves(notes)
  for (const pcm of [
    voice(glide, (t) => (Math.abs(t - 245) < 27 ? 0 : 0.3)),
    voice(glide, undefined, (t) => (t < 250 ? 0.01 : 0.39)),
    voice((t) => (t < 250 ? 60 : 61)),
    voice((t) => glide(t) + 12),
    new ArrayBuffer(44100),
    new ArrayBuffer(4000),
  ]) {
    const r = await vocalTurns(pcm, notes, x, 150, signal)
    expect(r.notes).toBe(notes)
    expect(r.curves).toBe(x)
  }
})

test('句末另有同键发声时把第二击放在能量回升处，证据不足保留原谱', async () => {
  const n: Phrasing = [
    [100, 245, 60, 70],
    [250, 900, 61, 67],
  ]
  const x = curves(n)
  expect((await vocalTurns(voice(glide), n, x, 150, signal)).notes).toBe(n)
  const result = await vocalTurns(
    voice(glide, (t) => 0.3 - 0.16 * Math.max(0, 1 - Math.abs(t - 487) / 65)),
    n,
    x,
    150,
    signal,
  )
  const [[a, b, k], [c, d, l]] = result.notes as [Phrasing[number], Phrasing[number]]
  expect([a, k, d, l]).toEqual([100, 61, 900, 61])
  expect(c - b).toBe(7)
  expect(c).toBeGreaterThan(480)
  expect(c).toBeLessThan(530)
  aligned(result)
})

test('同键连唱须在原音中测得持续变亮，第二击留抬指并轻弹', async () => {
  const n: Phrasing = [
    [100, 488, 60, 77],
    [500, 735, 63, 71],
  ]
  const x = curves(n)
  x[0]!.brightness.fill(80, 20)
  expect(
    (
      await vocalTurns(
        voice(() => 60),
        n,
        x,
        150,
        signal,
      )
    ).notes,
  ).toBe(n)
  const result = await vocalTurns(
    voice(
      () => 60,
      undefined,
      (t) => (t < 300 ? 0.015 : 0.29),
    ),
    n,
    x,
    150,
    signal,
  )
  expect(result.notes).toHaveLength(3)
  expect(result.notes[1]![0] - result.notes[0]![1]).toBe(7)
  expect(result.notes[1]!.slice(1)).toEqual([488, 60, 68])
  expect(result.notes[2]).toBe(n[1])
  aligned(result)
})

test('中间下滑要有独立的音量回升和音色变化，逐渐收声不补击', async () => {
  const n: Phrasing = [
    [100, 483, 60, 80],
    [500, 698, 60, 67],
  ]
  const x = curves(n)
  x[0]!.cents.fill(-290, 21)
  const pitch = (t: number) => (t < 305 ? 60 : 57)
  const color = (t: number) => (t < 281 ? 0.29 : 0.02)
  expect(
    (
      await vocalTurns(
        voice(pitch, (t) => Math.max(0.03, 0.43 - 0.00068 * t), color),
        n,
        x,
        150,
        signal,
      )
    ).notes,
  ).toBe(n)
  const level = (t: number) => 0.3 - 0.11 * Math.max(0, 1 - Math.abs(t - 290) / 54)
  const result = await vocalTurns(voice(pitch, level, color), n, x, 150, signal)
  expect(result.notes).toHaveLength(3)
  expect(result.notes[1]!.slice(1)).toEqual([483, 57, 41])
  aligned(result)
})

test('同键间只补真实回升的轻声，留足空隙，不把换气弹成音符', async () => {
  const n: Phrasing = [
    [100, 273, 60, 70],
    [500, 705, 60, 72],
  ]
  const x = curves(n)
  const pitch = (t: number) => (t < 320 || t > 460 ? 60 : 57)
  const level = (t: number) => (t < 265 || t > 480 ? 0.29 : t > 330 && t < 450 ? 0.12 : 0.004)
  const result = await vocalTurns(voice(pitch, level), n, x, 150, signal)
  expect(result.notes).toHaveLength(3)
  expect(result.notes[1]!.slice(2)).toEqual([57, 28])
  expect(Math.abs(result.notes[1]![0] - 330)).toBeLessThan(20)
  expect(Math.abs(result.notes[1]![1] - 450)).toBeLessThan(20)
  expect(result.notes[0]).toBe(n[0])
  expect(result.notes[2]).toBe(n[1])
  aligned(result)
  expect(
    (
      await vocalTurns(
        voice(pitch, (t) => (t >= 270 && t <= 480 ? 0 : 0.29)),
        n,
        x,
        150,
        signal,
      )
    ).notes,
  ).toBe(n)
})

test('保留手校、缺测、低精度表情与无效速度的输入，长曲可取消', async () => {
  const x = curves(notes)
  expect(checkVocalTurns(notes, [x[0], null], 150)).toBe(false)
  expect(checkVocalTurns(notes, [{ ...x[0], backingDb: undefined }, x[1]], 150)).toBe(false)
  expect(checkVocalTurns(notes, [x[0], { ...x[1], step: 0.02 }], 150)).toBe(false)
  expect(checkVocalTurns(notes, x, NaN)).toBe(false)
  const control = new AbortController()
  const long = Array.from({ length: 15 }, (_, i) =>
    notes.map(([a, b, k, v]) => [a + i * 600, b + i * 600, k, v] as Phrasing[number]),
  ).flat()
  const pending = vocalTurns(voice(glide), long, curves(long), 150, control.signal)
  control.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
})

test('逐键核对，一次变音不能被分析窗口误判成连滑，保留真实缓滑', async () => {
  const merged: number[] = [],
    missed: number[] = []
  for (let key = 40; key <= 77; key++) {
    const n: Phrasing = [
      [100, 245, key, 72],
      [250, 518, key + 1, 67],
    ]
    const x = curves(n)
    const jump = await vocalTurns(
      voice((t) => (t < 250 ? key : key + 1)),
      n,
      x,
      150,
      signal,
    )
    if (jump.changes) merged.push(key)
    const smooth = await vocalTurns(
      voice((t) => glide(t) + key - 60),
      n,
      x,
      150,
      signal,
    )
    if (!smooth.changes) missed.push(key)
  }
  expect(merged).toEqual([])
  expect(missed).toEqual([])
})

test('间隔内很短的低声按原音裁剪，不拉长两端的静音', async () => {
  const n: Phrasing = [
    [100, 325, 60, 70],
    [600, 805, 60, 72],
  ]
  const active = (t: number) => t >= 440 && t < 502
  for (const floor of [0, 0.004]) {
    const audio = voice(
      (t) => (active(t) ? 57 : 60),
      (t) => (t < 325 || t >= 600 ? 0.29 : active(t) ? 0.12 : floor),
    )
    const result = await vocalTurns(audio, n, curves(n), 120, signal)
    expect(result.notes).toHaveLength(3)
    const [a, b, k] = result.notes[1]!
    expect(k).toBe(57)
    expect(a).toBeGreaterThanOrEqual(425)
    expect(b).toBeLessThanOrEqual(517)
    expect(b - a).toBeGreaterThanOrEqual(55)
    aligned(result)
  }
})

test('补出内侧的轻音时保留前一颗持续的主音', async () => {
  const n: Phrasing = [
    [100, 582, 59, 80],
    [600, 798, 60, 67],
  ]
  const x = curves(n)
  x[0]!.cents.fill(100, 17, 26).fill(-200, 26)
  const audio = voice(
    (t) => (t < 270 ? 59 : t < 355 || t >= 600 ? 60 : 57),
    (t) => 0.3 - 0.11 * Math.max(0, 1 - Math.abs(t - 340) / 54),
    (t) => (t < 331 ? 0.29 : 0.02),
  )
  const result = await vocalTurns(audio, n, x, 120, signal)
  expect(result.notes.map((row) => row[2])).toEqual([59, 57, 60])
  aligned(result)
})

test('滑入后同键再发声时只轻带一次，已有的相邻同键不重复补，单独颤音不切开', async () => {
  const n: Phrasing = [
    [40, 170, 60, 72],
    [170, 940, 61, 67],
  ]
  const bump = (t: number) => Math.max(0, 1 - Math.abs(t - 685) / 65)
  const pitch = (t: number) => glide(t + 80) + bump(t)
  const level = (t: number) =>
    0.25 - 0.046 * Math.max(0, 1 - Math.abs(t - 627) / 33) + 0.064 * bump(t)
  const audio = voice(pitch, level, (t) => (t < 705 ? 0.08 : 0.28))
  const result = await vocalTurns(audio, n, curves(n), 200, signal)
  expect(result.notes).toHaveLength(2)
  const second = result.notes[1]!
  expect(second[0]).toBeGreaterThan(622)
  expect(second[0]).toBeLessThan(666)
  expect(second.slice(1)).toEqual([940, 61, 55])
  aligned(result)
  const split: Phrasing = [n[0]!, [170, 565, 61, 67], [570, 940, 61, 64]]
  const existing = await vocalTurns(audio, split, curves(split), 200, signal)
  expect(existing.notes).toEqual(result.notes)
  aligned(existing)
  const soft: Phrasing = [
    [40, 170, 60, 96],
    [170, 633, 61, 93],
    [640, 940, 61, 51],
  ]
  const kept = await vocalTurns(audio, soft, curves(soft), 200, signal)
  expect(kept.notes).toHaveLength(2)
  expect(kept.notes[1]![3]).toBe(51)
  expect(kept.curves[1]).toMatchObject({ pianoBalanceDb: 1 })
  aligned(kept)
  const uneven: Phrasing = [
    [40, 170, 60, 72],
    [172, 948, 61, 67],
  ]
  const rows = curves(uneven)
  rows[1]!.brightness = rows[1]!.brightness.map((_, i) => i)
  const moved = await vocalTurns(audio, uneven, rows, 200, signal)
  expect(moved.notes).toHaveLength(2)
  const [s, e] = moved.notes[1]!
  const index = Math.round((s - 172) / 10)
  expect(readExpression(moved.curves[1], e - s)?.brightness).toEqual(
    rows[1]!.brightness.slice(index, index + Math.ceil((e - s) / 10)),
  )
  expect((await vocalTurns(voice(pitch), n, curves(n), 200, signal)).notes).toHaveLength(1)
  const unit = (z: number) => Math.max(0, Math.min(1, z))
  const crescendo = voice(
    (t) => glide(t + 80) + 0.8 * bump(t),
    (t) => 0.15 + 0.18 * unit((t - 535) / 200),
    (t) => 0.045 + 0.24 * unit((t - 595) / 190),
  )
  expect((await vocalTurns(crescendo, n, curves(n), 200, signal)).notes).toHaveLength(1)
})
