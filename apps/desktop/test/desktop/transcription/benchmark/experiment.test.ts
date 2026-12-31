import { expect, it } from 'vitest'
import { evaluate, type Trial } from './experiment'

const sample: Trial = {
  reference: [
    [100, 170, 64],
    [180, 290, 65],
    [310, 400, 64],
  ],
  sections: [
    { kind: 'dense', start: 0, end: 300, ignore: [[140, 205]] },
    { kind: 'ordinary', start: 300, end: 500 },
  ],
  tracks: {
    A: [
      [101, 170, 64],
      [310, 390, 67],
    ],
    B: [
      [135, 214, 64],
      [224, 260, 65],
      [310, 400, 64],
    ],
  },
}

it('相同录音、相同选段才参与汇总。容差和争议区分别呈现', () => {
  const x = evaluate([sample, sample])
  expect(x.length).toBe(2 * 3 * 2 * 3)
  expect(
    x.find((r) => r.variant === 'A' && r.tolerance === 50 && r.trusted && r.group === 'all'),
  ).toMatchObject({
    correct: 2,
    wrong: 2,
    missing: 0,
    extra: 0,
    f1: 0.5,
  })
  expect(
    x.find((r) => r.variant === 'B' && r.tolerance === 30 && !r.trusted && r.group === 'dense'),
  ).toMatchObject({
    correct: 0,
    wrong: 0,
    missing: 4,
    extra: 4,
  })
  expect(
    x.find((r) => r.variant === 'B' && r.tolerance === 50 && !r.trusted && r.group === 'dense'),
  ).toMatchObject({
    correct: 4,
    wrong: 0,
    missing: 0,
    extra: 0,
  })
})

it('不静默丢弃缺测版本、重复窗口和空实验', () => {
  expect(() => evaluate([sample, { ...sample, tracks: { A: [] } }])).toThrow()
  expect(() => evaluate([])).toThrow()
  expect(() => evaluate([{ ...sample, sections: [] }])).toThrow()
  expect(() => evaluate([{ ...sample, tracks: {} }])).toThrow()
  expect(() =>
    evaluate([{ ...sample, sections: [...sample.sections, ...sample.sections] }]),
  ).toThrow()
})

it('相邻窗口按参照起音归组，不能把跨界四毫秒拆成多音加漏音', () => {
  const data: Trial = {
    reference: [
      [220, 290, 64],
      [298, 390, 64],
    ],
    tracks: {
      A: [
        [222, 250, 64],
        [302, 390, 64],
      ],
      B: [
        [222, 250, 64],
        [275, 390, 64],
      ],
    },
    sections: [
      { kind: 'dense', start: 0, end: 300 },
      { kind: 'ordinary', start: 300, end: 500 },
    ],
  }
  const rows = evaluate([data])
  for (const group of ['dense', 'all'])
    expect(
      rows.find((r) => r.variant === 'A' && r.trusted && r.tolerance === 50 && r.group === group),
    ).toMatchObject({
      correct: 2,
      wrong: 0,
      missing: 0,
      extra: 0,
      f1: 1,
      repeatHits: 1,
      broken: 1,
    })
  expect(
    rows.find(
      (r) => r.variant === 'A' && r.trusted && r.tolerance === 50 && r.group === 'ordinary',
    ),
  ).toMatchObject({ correct: 0, extra: 0, voiced: 90 })
})

it('同一总数需要看到逐曲得失，全遮蔽不能算成静音通过', () => {
  const some: Trial = {
    reference: [[60, 105, 63]],
    tracks: { A: [[60, 105, 63]], B: [] },
    sections: [{ kind: 'fast', start: 0, end: 210 }],
  }
  const mute: Trial = {
    ...some,
    sections: [{ kind: 'fast', start: 0, end: 210, ignore: [[0, 210]] }],
  }
  const rows = evaluate([some, { ...some, tracks: { B: some.tracks.A!, A: [] } }, mute])
  const r = rows.find(
    (q) => q.variant === 'B' && q.trusted && q.tolerance === 50 && q.group === 'all',
  )
  expect(r).toMatchObject({
    clips: 2,
    validMs: 420,
    items: [
      { number: 1, f1: 0 },
      { number: 2, f1: 1 },
      { number: 3, f1: null, validMs: 0, clips: 0 },
    ],
  })
})
