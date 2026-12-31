import { expect, test, vi } from 'vitest'
import { needsAnchorReview, reviewAnchors } from '../../../src/importer/performance/phraseAnchors'
import { readExpression } from '../../../src/library/score/expression'
import { readPhrasing, type Phrasing } from '../../../src/library/score/phrasing'

const signal = new AbortController().signal
const hz = (key: number) => 440 * 2 ** ((key - 69) / 12)

function wave(seconds: number, sample: (ms: number, time: number) => number) {
  const audio = new ArrayBuffer(2 * 22050 * seconds)
  const pcm = new DataView(audio)
  for (let i = 0; i < 22050 * seconds; i++) {
    pcm.setInt16(2 * i, Math.round(32767 * sample(i / 22.05, i / 22050)), true)
  }
  return audio
}

function curves(notes: Phrasing) {
  return notes.map(([a, b]) => {
    const n = Math.ceil((b - a) / 10)
    return {
      step: 0.01,
      levels: Array<number>(n).fill(0.8),
      cents: Array<number>(n).fill(0),
      brightness: Array<number>(n).fill(45),
      backingDb: -23,
      pianoDipDb: 0,
      pianoBalanceDb: 0.6,
    }
  })
}

const held: Phrasing = [
  [103, 357, 59, 67],
  [357, 502, 60, 65],
  [502, 792, 59, 70],
]
function chord(
  key: number,
  dir: number,
  add = 0,
  accent = false,
  harmony = true,
  variant?: 'late' | 'early' | 'detuned' | 'breath' | 'pause',
  pauseOffset = 0,
) {
  return wave(1, (ms, t) => {
    const play = (m: number) => {
      const a = 2 * Math.PI * hz(m) * t
      return Math.sin(a) + 0.47 * Math.sin(2 * a + 0.2)
    }
    const start = variant === 'late' ? 417 : 357
    const end = variant === 'early' ? 442 : 502
    const inside = Math.max(0, Math.min(1, (ms - start) / 8, (end - ms) / 8))
    const pause = variant === 'breath' || variant === 'pause'
    const gate = pause
      ? Math.max(
          0,
          Math.min(1, (Math.abs(ms - 357 - pauseOffset) - 6) / (variant === 'pause' ? 8 : 16)),
        )
      : 1
    const other = pause ? 0.24 : harmony ? 0.1 : 0
    const level = accent ? 1 - 0.8 * Math.exp(-0.5 * ((ms - 357) / 16) ** 2) : 1
    return (
      level * (gate * 0.16 * play(key) + other * play(key + 4 * dir)) +
      inside * add * play(key + dir + (variant === 'detuned' ? 0.3 : 0))
    )
  })
}

test('两声部持续时去掉没有独立基音的中间键，保留下一字的落点、按键和表情对齐', async () => {
  for (const dir of [-1, 1]) {
    const notes = structuredClone(held)
    notes[1]![2] = 59 + dir
    const e = curves(notes)
    e[1]!.pianoDipDb = 4
    e[1]!.brightness.fill(63)
    const prior = structuredClone({ notes, e })
    expect(needsAnchorReview(notes, e, 120)).toBe(true)
    const out = await reviewAnchors(chord(59, dir), notes, e, 120, signal)
    expect(out.notes).toEqual([[103, 502, 59, 67], notes[2]])
    expect(out.removed).toBe(1)
    expect(out.curves[1]).toBe(e[2])
    const curve = readExpression(out.curves[0], 399)!
    expect(curve.pianoDipDb).toBe(4)
    expect(curve.pianoBalanceDb).toBe(0.6)
    expect(curve.brightness!.slice(25, 27)).toEqual([45, 63])
    expect(curve.cents).toEqual(Array(40).fill(0))
    expect(readPhrasing(out.notes, 1)).toEqual(out.notes)
    expect({ notes, e }).toEqual(prior)
  }
})

test('第三个轻声、真实新字、单声部和来源不足时均不吞掉经过音', async () => {
  const e = curves(held)
  for (const pcm of [
    chord(59, 1, 0.033),
    chord(59, 1, 0.12),
    chord(59, 1, 0, true),
    chord(59, 1, 0, false, false),
    new ArrayBuffer(2000),
  ]) {
    const out = await reviewAnchors(pcm, held, e, 120, signal)
    expect(out.notes).toBe(held)
    expect(out.curves).toBe(e)
  }
  for (const i of [0, 1, 2]) {
    const invalid: unknown[] = curves(held)
    invalid[i] = null
    expect(needsAnchorReview(held, invalid, 120)).toBe(false)
  }
  expect(needsAnchorReview(held, e, NaN)).toBe(false)
  e[0]!.pianoDipDb = 5
  expect(needsAnchorReview(held, e, 120)).toBe(false)
})

test('重叠时保留只唱出半个字、音准略偏的邻音，以及被和声盖住的重新咬字', async () => {
  for (const [key, gain, variant] of [
    [59, 0.033, 'late'],
    [59, 0.033, 'early'],
    [70, 0.06, 'detuned'],
    [59, 0, 'breath'],
    [59, 0, 'pause'],
  ] as const) {
    const rows = held.map(([a, b, k, v]) => [a, b, k + key - 59, v]) as Phrasing
    const e = curves(rows)
    if (variant === 'breath') e[0]!.pianoDipDb = 1.6
    if (variant === 'pause') e[0]!.pianoDipDb = 1.7
    const result = await reviewAnchors(
      chord(key, 1, gain, false, true, variant),
      rows,
      e,
      120,
      signal,
    )
    expect.soft(result.notes, variant).toBe(rows)
  }
})

test('短气口在分界前后略有偏移时，仍保留和声下重新开口的短字', async () => {
  for (const offset of [-24, -8, 8, 24]) {
    const e = curves(held)
    e[0]!.pianoDipDb = 1.7
    const pcm = chord(59, 1, 0, false, true, 'pause', offset)
    const result = await reviewAnchors(pcm, held, e, 120, signal)
    expect(result.notes).toBe(held)
  }
})

test('低音区分不开前后两个声部时保留短邻音', async () => {
  const rows: Phrasing = [
    [103, 357, 47, 67],
    [357, 551, 48, 63],
    [551, 792, 47, 71],
  ]
  const audio = wave(1, (ms, t) => {
    const sing = (m: number) => {
      const a = 2 * Math.PI * hz(m) * t
      return Math.sin(a) + 0.475 * Math.sin(2 * a + 0.2)
    }
    const late = Math.max(0, Math.min(1, (ms - 447) / 8, (551 - ms) / 8))
    return 0.16 * sing(47) + 0.094 * sing(51) + late * 0.032 * sing(48.3)
  })
  expect((await reviewAnchors(audio, rows, curves(rows), 120, signal)).notes).toBe(rows)
})

test('旧曲复核中断时不交付部分修改', async () => {
  const rows: Phrasing = []
  for (let n = 0; n < 12; n++)
    for (const [a, b, k, v] of held) rows.push([a + n * 1000, b + n * 1000, k, v])
  const before = structuredClone(rows)
  const controller = new AbortController()
  vi.useFakeTimers()
  try {
    const result = reviewAnchors(new ArrayBuffer(1), rows, curves(rows), 120, controller.signal)
    controller.abort()
    const stopped = expect(result).rejects.toMatchObject({ name: 'AbortError' })
    await vi.runAllTimersAsync()
    await stopped
    expect(rows).toEqual(before)
  } finally {
    vi.useRealTimers()
  }
})
function slide(
  span: number,
  start: number,
  from: number,
  stop: number,
  tone: (x: number) => number,
  fade: number,
) {
  let phase = 0
  return wave(span, (ms) => {
    const x = Math.max(0, Math.min(1, (ms - start) / (stop - start)))
    phase += (2 * Math.PI * hz(from + tone(x))) / 22050
    return (0.23 - fade * x) * (Math.sin(phase) + 0.22 * Math.sin(phase * 2))
  })
}

test('短句末尾连续滑落用字头的音轻收，唱稳的半音与跳到低声部保留', async () => {
  const rows: Phrasing = Array.from({ length: 5 }, (_, i) => [i * 180, i * 180 + 175, 63, 70])
  rows.push(
    [935, 1100, 62, 68],
    [1760, 1900, 67, 64],
    [2000, 2180, 63, 70],
    [2200, 2380, 63, 70],
    [2400, 2580, 63, 70],
  )
  const e = curves(rows)
  e[5]!.cents = [90, 92, 98, 80, 55, 30, 12, -8, -42, -79, -103, -135, -156, -178, -196, -201, -211]
  const sing = (f: (t: number) => number, fade = 0.1) =>
    reviewAnchors(slide(3, 935, 62, 1100, f, fade), rows, e, 120, signal)
  const x = await sing((t) => 1 - Math.max(0, t - 0.2) * 4.15)
  expect(x.notes[5]).toEqual([935, 1100, 63, 53])
  expect(x.pitchChanges).toBe(1)
  expect(x.notes.length).toBe(rows.length)
  expect(x.curves[5]).toMatchObject({ cents: e[5]!.cents.map((v) => v - 100) })
  expect((await sing((t) => 1 - t)).notes).toBe(rows)
  expect((await sing((t) => (t < 0.48 ? 1 : -2))).notes).toBe(rows)
  expect((await sing((t) => 1 - Math.max(0, t - 0.2) * 4.15, 0)).notes).toBe(rows)
  expect((await sing((t) => (t < 0.25 ? 1 : t < 0.7 ? 0 : -2))).notes).toBe(rows)
})

test('短促下滑需要至少两句一致的重复证据，稳定的真实经过音优先保留', async () => {
  const notes: Phrasing = []
  for (let r = 0; r < 3; r++)
    for (const [i, k] of [59, 61, r === 1 ? 60 : 61, 59, 59].entries()) {
      const t = 2000 * r + i * 180
      notes.push([t, t + 173, k, 70])
    }
  notes.push([4910, 5080, 61, 70], [5110, 5280, 61, 70], [5310, 5480, 61, 70])
  const e = curves(notes)
  e[7]!.cents = [63, 70, 72, 67, 60, 56, 50, 47, 41, 35, 29, 22, 21, 14, 10, 5, -5, -10]
  const pcm = slide(6, 2360, 60, 2533, (t) => 0.82 - 0.95 * t, 0)
  const accepted = await reviewAnchors(pcm, notes, e, 120, signal)
  expect(accepted.notes[7]).toEqual([2360, 2533, 61, 70])
  expect(accepted.notes.slice(8)).toEqual(notes.slice(8))
  expect(
    (
      await reviewAnchors(
        slide(6, 2360, 60, 2533, (t) => (t < 0.35 ? 1 : 0), 0),
        notes,
        e,
        120,
        signal,
      )
    ).notes,
  ).toBe(notes)
  for (const jump of [75, 80, 100, 115, 125]) {
    const step = structuredClone(e)
    step[7]!.cents = step[7]!.cents.map((_, i) => (i * 10 < jump ? 100 : 0))
    const voice = slide(6, 2360, 60, 2533, (t) => (t * 173 < jump ? 1 : 0), 0)
    expect
      .soft((await reviewAnchors(voice, notes, step, 120, signal)).notes, String(jump))
      .toBe(notes)
  }
  const different = structuredClone(notes)
  different[14]![2] = 65
  expect((await reviewAnchors(pcm, different, e, 120, signal)).notes).toBe(different)
})
