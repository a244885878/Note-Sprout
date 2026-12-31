import { expect, it } from 'vitest'
import { traceVoice, type Measurements } from '../../../../electron/renderer/transcription/trace'
import type { Phrasing } from '../../../../src/library/score/phrasing'
import { evidence, signal } from './measurement'

function isolated(pitch: (ms: number) => number, attacks: number[]) {
  const input = signal(pitch, attacks)
  input.polyphony = evidence(
    (t, k) => (Math.abs(pitch(t) - k) < 0.5 ? 0.76 : 0.04),
    (t, k) => (attacks.some((a) => Math.abs(a - t) < 14 && pitch(a) === k) ? 0.9 : 0.08),
  )
  return input
}

function check(input: Measurements, score: Phrasing, want: Phrasing) {
  const original = structuredClone(score)
  const { notes } = traceVoice(input, score)
  expect(score).toEqual(original)
  expect(notes.map((n) => n[2])).toEqual(want.map((n) => n[2]))
  for (const [i, [a, b]] of notes.entries()) {
    expect(Math.abs(a - want[i]![0])).toBeLessThanOrEqual(12)
    expect(Math.abs(b - want[i]![1])).toBeLessThanOrEqual(12)
    if (i) expect(a).toBeGreaterThanOrEqual(notes[i - 1]![1])
  }
}

it('两键连唱转折偏早或偏晚时按原声换键，保留已经对齐的相邻落键', () => {
  for (const root of [50, 65, 74]) {
    for (const step of [-4, 2, 5]) {
      const k = root + step
      const input = isolated((t) => (t < 315 ? root : k), [180])
      for (const offset of [-45, 0, 45]) {
        const split = 315 + offset
        check(
          input,
          [
            [180, split, root, 68],
            [split, 470, k, 63],
          ],
          [
            [180, 315, root, 68],
            [315, 470, k, 63],
          ],
        )
      }
    }
  }
})

it('快句中两段唱稳的音被写成一个音时，恢复实际转折，首尾都不延长', () => {
  for (const root of [53, 67]) {
    for (const step of [-4, 3]) {
      const k = root + step
      const input = isolated((t) => (t < 305 ? root : k), [180])
      for (const draft of [root, k])
        check(
          input,
          [[180, 430, draft, 66]],
          [
            [180, 305, root, 66],
            [305, 430, k, 66],
          ],
        )
    }
  }
})

it('快句中的缓滑、颤动、两声部持续并存或中央声部不换音时不补键', () => {
  const line: Phrasing = [[180, 430, 60, 70]]
  const change = (t: number) => (t < 305 ? 60 : 63)
  const two = isolated(change, [180])
  two.polyphony = evidence((_, key) => (key === 60 || key === 63 ? 0.74 : 0))
  const center = isolated(change, [180])
  center.direct = { energy: new Float32Array(600).fill(1), swift: signal(() => 60, []).swift }
  const glide = isolated((t) => 60 + 3 * Math.min(1, Math.max(0, (t - 220) / 180)), [180])
  const tremolo = isolated((t) => 60 + 0.75 * Math.sin(t / 22), [180])
  for (const sample of [two, center, glide, tremolo]) check(sample, line, line)
})

it('整颗音短于 95 毫秒时，只在两路基频和逐键证据都指向同一键时纠错', () => {
  const brief: Phrasing = [
    [155, 295, 58, 64],
    [295, 380, 59, 63],
    [380, 540, 60, 71],
  ]
  const line: Phrasing = [
    [155, 295, 58, 64],
    [295, 380, 55, 63],
    [380, 540, 60, 71],
  ]
  const example = (mid = 55) =>
    isolated((t) => (t < 295 ? 58 : t < 380 ? mid : 60), [155, 295, 380])
  check(example(), brief, line)
  const competing = example()
  competing.polyphony = evidence((_, k) => (k === 55 || k === 59 ? 0.68 : 0.07))
  const against = example()
  against.direct = { energy: new Float32Array(600).fill(1), swift: example(59).swift }
  const missing = example()
  delete missing.polyphony
  for (const item of [competing, against, missing, example(71)]) check(item, brief, brief)
})

it('晚到的短音不能借用下一个音节的起声来拒绝对齐', () => {
  const signal = isolated((t) => (t < 295 ? 60 : t < 380 ? 63 : 58), [155, 380])
  check(
    signal,
    [
      [155, 335, 60, 64],
      [335, 380, 63, 69],
      [380, 540, 58, 64],
    ],
    [
      [155, 295, 60, 64],
      [295, 380, 63, 69],
      [380, 540, 58, 64],
    ],
  )
})

it('相邻键只按快句中唱稳且单独起声的目标修正，保护唱稳的原键、滑尾和两个声部', () => {
  const track: Phrasing = [[160, 285, 60, 65]]
  function take(pitch: (t: number) => number) {
    const data = signal(pitch, [160])
    data.direct = { energy: new Float32Array(600).fill(1), swift: data.swift.slice() }
    data.polyphony = evidence(
      (_, k) => (k === 61 ? 0.65 : k === 60 ? 0.22 : 0.06),
      (t, k) => (k === 61 && Math.abs(t - 160) < 20 ? 0.83 : 0.09),
    )
    return data
  }
  const rising = (t: number) => (t < 175 ? 60 : 60.68)
  const input = take(rising)
  check(input, track, [[160, 285, 61, 65]])
  const layer = take(rising)
  layer.polyphony = evidence((_, k) => (k === 60 || k === 61 ? 0.75 : 0.05))
  const opposed = take(rising)
  opposed.direct!.swift = signal(() => 60, []).swift
  const noAttack = take(rising)
  noAttack.polyphony = evidence((_, k) => (k === 61 ? 0.65 : 0.12))
  const held = take((t) => (t < 205 ? 60 : 60.7))
  const wavering = take((t) => 60 + 0.6 * Math.sin(t / 25))
  for (const item of [layer, opposed, noAttack, held, wavering]) check(item, track, track)
})

it('短暂低谷跨过辅音时保留原字头，不能把提前测到的音高当成触键时刻', () => {
  const track: Phrasing = [
    [155, 340, 60, 65],
    [340, 535, 63, 67],
  ]
  const key = (t: number) => (t < 305 ? 60 : 63)
  const input = isolated(key, [155, 355])
  input.pcm = signal(key, [], (t) => (t >= 298 && t < 346 ? 0.29 : 1)).pcm
  for (let i = 15; i <= 17; ++i) input.syllables[i * 3 + 2] = 0.15
  check(input, track, track)
})

it('去掉未发声的尾部后，用实际唱出的短音核对相邻键', () => {
  const pitch = (t: number) => (t < 300 ? 60.67 : t < 415 ? 0 : 65)
  const input = signal(pitch, [160, 415], (t) => (t >= 300 && t < 415 ? 0.02 : 1))
  input.direct = { energy: new Float32Array(600).fill(1), swift: input.swift.slice() }
  input.polyphony = evidence(
    (t, k) => (k === Math.round(pitch(t)) ? 0.72 : 0.12),
    (t, k) => (k === 61 && Math.abs(t - 160) < 18 ? 0.84 : 0.07),
  )
  input.syllables[3 * 15 + 1] = 0.84
  for (let j = 15; j < 21; j++) input.syllables[3 * j + 2] = 0.05
  const found = traceVoice(input, [
    [160, 415, 60, 68],
    [415, 600, 65, 70],
  ]).notes
  expect(found[0]![1]).toBeLessThan(340)
  expect(found.map((n) => n[2])).toEqual([61, 65])
})

it('连唱中的第一次落键已在前一音出现，不再从下一音左侧重复补键', () => {
  const pitch = (t: number) => (t < 360 ? 60 : 64)
  const input = isolated(pitch, [85])
  const track: Phrasing = [
    [85, 230, 60, 65],
    [230, 500, 64, 67],
  ]
  check(input, track, track)
})

it('没有第二个字头时，邻键复核不能在同一元音内制造同键连击', () => {
  const pitch = (t: number) => (t < 175 ? 60 : t < 285 ? 60.68 : 61)
  const data = signal(pitch, [160])
  data.polyphony = evidence(
    (_, k) => (k === 61 ? 0.65 : k === 60 ? 0.22 : 0.06),
    (t, k) => (k === 61 && Math.abs(t - 160) < 20 ? 0.83 : 0.09),
  )
  data.direct = { energy: new Float32Array(600).fill(1), swift: data.swift.slice() }
  const line: Phrasing = [
    [160, 285, 60, 65],
    [315, 470, 61, 71],
  ]
  check(data, line, line)
})

it('辅音后先重新发声再滑入目标时，不能把已有的字头推迟到唱稳的位置', () => {
  const track: Phrasing = [
    [155, 300, 60, 64],
    [300, 535, 63, 69],
  ]
  for (const gain of [0.22, 0]) {
    const key = (t: number) => (t < 345 ? 60 : 63)
    const input = isolated(key, [155, 300])
    input.pcm = signal(key, [], (t) => (t >= 260 && t < 300 ? gain : 1)).pcm
    input.direct = { energy: new Float32Array(600).fill(1), swift: input.swift.slice() }
    input.polyphony = evidence(
      (t, k) => (key(t) === k ? 0.76 : 0.04),
      (t, k) => (Math.abs(t - 300) < 15 && k === 63 ? 0.9 : 0.08),
    )
    input.articulation![15] = 2
    check(input, track, track)
  }
})

it('两个检索窗重叠也不能把同一个独立字头同时分给两个候选时刻', () => {
  const track: Phrasing = [
    [155, 300, 60, 64],
    [300, 535, 63, 69],
  ]
  const input = isolated((t) => (t < 345 ? 60 : 63), [155, 300])
  check(input, track, track)
})

it('单声道局部基频分属相邻键时，其他乐句的高置信度不能触发这里补音', () => {
  const score: Phrasing = [[180, 430, 60, 65]]
  const input = isolated((t) => (t < 305 ? 60 : 63), [180])
  for (let i = 0; i < input.swift.length / 2; i++) {
    if (i * 16 >= 305) input.swift[i * 2]! += 0.65
    input.swift[i * 2 + 1] = i * 16 > 800 ? 0.96 : 0.51
  }
  input.polyphony = evidence((t, k) =>
    k === 60 ? (t < 305 ? 0.74 : 0.48) : k === 63 ? (t < 305 ? 0.07 : 0.71) : 0.04,
  )
  check(input, score, score)
})

it('同一个起声峰延续到后面几帧时，保留逐键独立起音支持的原字头', () => {
  const track: Phrasing = [
    [155, 300, 60, 64],
    [300, 535, 63, 69],
  ]
  const pitch = (t: number) => (t < 345 ? 60 : 63)
  const input = isolated(pitch, [155, 300])
  input.syllables[16 * 3] = 0.73
  input.syllables[17 * 3] = 0.55
  input.articulation![15] = 2
  input.polyphony = evidence(
    (t, k) => (pitch(t) === k ? 0.76 : 0.04),
    (t, k) => (Math.abs(t - 300) < 15 && k === 63 ? 0.9 : 0.08),
  )
  check(input, track, track)
})

it('连续两个交界同时偏移时先对齐再纠音，中间的快音不能被两侧吃掉', () => {
  for (const width of [85, 90, 115]) {
    const end = 310 + width
    const pitch = (t: number) => (t < 310 ? 52 : t < end ? 47 : 50)
    const target: Phrasing = [
      [150, 310, 52, 71],
      [310, end, 47, 65],
      [end, 600, 50, 67],
    ]
    for (const peaks of [[150], [150, 310, end]]) {
      const data = isolated(pitch, peaks)
      data.direct = { energy: new Float32Array(600).fill(1), swift: data.swift.slice() }
      for (const offset of [-55, 55]) {
        const early = 310 + offset,
          late = end + offset
        check(
          data,
          [
            [150, early, 52, 71],
            [early, late, 47, 65],
            [late, 600, 50, 67],
          ],
          target,
        )
      }
    }
  }
})

it('已有半音和八度以内大跳也可跟随明确的相邻交接，不从这些间隔自行补键', () => {
  for (const end of [48, 55]) {
    const pitch = (t: number) => (t < 310 ? 52 : t < 400 ? 47 : end)
    const input = isolated(pitch, [150])
    const target: Phrasing = [
      [150, 310, 52, 71],
      [310, 400, 47, 65],
      [400, 600, end, 67],
    ]
    for (const offset of [-55, 55]) {
      check(
        input,
        [
          [150, 310 + offset, 52, 71],
          [310 + offset, 400 + offset, 47, 65],
          [400 + offset, 600, end, 67],
        ],
        target,
      )
    }
  }
})

it('半音慢滑、两键同时持续或八度混淆时不追逐交界', () => {
  const track: Phrasing = [
    [150, 330, 60, 71],
    [330, 540, 61, 69],
  ]
  const glide = isolated((t) => 60 + Math.min(1, Math.max(0, (t - 295) / 160)), [150])
  const overlap = isolated((t) => (t < 375 ? 60 : 61), [150])
  overlap.polyphony = evidence((_, k) => (k === 60 || k === 61 ? 0.72 : 0.08))
  check(glide, track, track)
  check(overlap, track, track)
  const jump: Phrasing = [
    [150, 330, 60, 71],
    [330, 540, 72, 69],
  ]
  check(
    isolated((t) => (t < 375 ? 60 : 72), [150]),
    jump,
    jump,
  )
})

it('短音尾部升向下一起声的概率不算独立字头，保护 75 毫秒的完整落键', () => {
  const data = isolated((t) => (t < 315 ? 60 : t < 390 ? 63 : 58), [155, 390])
  for (let i = 16; i <= 19; i++) data.syllables[i * 3] = (i - 15) * 0.18
  const wanted: Phrasing = [
    [155, 315, 60, 64],
    [315, 390, 63, 68],
    [390, 575, 58, 62],
  ]
  check(
    data,
    [
      [155, 355, 60, 64],
      [355, 390, 63, 68],
      [390, 575, 58, 62],
    ],
    wanted,
  )
  check(
    data,
    [
      [155, 390, 60, 64],
      [390, 575, 58, 62],
    ],
    wanted,
  )
})

it('独立的逐键起音与双基频转折吻合时，紧邻的弱音节峰不应把快音挤短', () => {
  const pitch = (t: number) => (t < 305 ? 60 : t < 410 ? 63 : 58)
  const input = isolated(pitch, [150, 305])
  for (let j = 14; j < 20; j++)
    input.syllables[j * 3] = [0.04, 0.12, 0.26, 0.44, 0.58, 0.5][j - 14]!
  const track: Phrasing = [
    [150, 350, 60, 66],
    [350, 410, 63, 65],
    [410, 570, 58, 66],
  ]
  check(input, track, [
    [150, 305, 60, 66],
    [305, 410, 63, 65],
    [410, 570, 58, 66],
  ])
  input.articulation![18] = 2
  check(input, track, track)
})

it('原稿交界被字头锁定而换音滞后时，不能把随后独立唱出的快音纠成前一键', () => {
  const pitch = (t: number) => (t < 325 ? 60 : t < 410 ? 64 : 62)
  const input = isolated(pitch, [150, 260, 345])
  input.direct = { energy: new Float32Array(600).fill(1), swift: input.swift.slice() }
  const track: Phrasing = [
    [150, 260, 60, 66],
    [260, 345, 64, 70],
    [345, 590, 62, 67],
  ]
  expect(traceVoice(input, track).notes.map((n) => n[2])).toEqual([60, 64, 62])
})

it('短音纠错不能把紧接的下一键独立触发当作本音的证据', () => {
  const input = isolated((t) => (t < 295 ? 58 : t < 380 ? 55 : 59), [155, 295, 380])
  const track: Phrasing = [
    [155, 295, 58, 64],
    [295, 380, 59, 63],
    [380, 540, 59, 71],
  ]
  check(input, track, [
    [155, 295, 58, 64],
    [295, 380, 55, 63],
    [380, 540, 59, 71],
  ])
})

it('一个交界偏差很小时也要保住整颗快音，两边都已接近则不追逐微小偏差', () => {
  const input = isolated((t) => (t < 310 ? 60 : t < 385 ? 69 : 60), [150])
  input.direct = { energy: new Float32Array(600).fill(1), swift: input.swift.slice() }
  const track: Phrasing = [
    [150, 330, 60, 69],
    [330, 365, 69, 66],
    [365, 505, 60, 67],
  ]
  check(input, track, [
    [150, 310, 60, 69],
    [310, 385, 69, 66],
    [385, 505, 60, 67],
  ])
  const close: Phrasing = [
    [150, 320, 60, 69],
    [320, 395, 69, 66],
    [395, 505, 60, 67],
  ]
  expect(traceVoice(input, close).notes).toEqual(close)
})
