import { describe, expect, it } from 'vitest'
import { compare, summarize, type Note } from './alignment'

describe('主旋律参照的一对一配对', () => {
  it('先保住真实同键起音，不能被更早的错键或同音碎片抢走', () => {
    const ref: Note[] = [
      [100, 170, 60],
      [170, 270, 62],
    ]
    const stats = compare(ref, [
      [72, 108, 65],
      [108, 151, 60],
      [151, 240, 62],
    ])
    expect(stats).toMatchObject({ correct: 2, wrong: 0, extra: 1, missing: 0, onsetError: 27 })
    expect(
      compare(
        [[120, 260, 62]],
        [
          [76, 117, 62],
          [117, 252, 62],
        ],
      ),
    ).toMatchObject({
      correct: 1,
      extra: 1,
      onsetError: 3,
      endError: 8,
    })
  })

  it('同音换字每个起点只能用一次，换错音只记一类原因', () => {
    const ref: Note[] = [
      [52, 126, 61],
      [126, 249, 61],
      [250, 420, 62],
    ]
    const one = compare(ref, [
      [70, 241, 61],
      [244, 419, 74],
    ])
    expect(one).toMatchObject({
      correct: 1,
      wrong: 1,
      missing: 1,
      extra: 0,
      repeats: 1,
      repeatHits: 0,
    })
    expect(summarize([one])).toMatchObject({ precision: 0.5, recall: 1 / 3, f1: 0.4 })
    expect(compare(ref, ref)).toMatchObject({ correct: 3, repeats: 1, repeatHits: 1 })
    expect(compare(ref, [[126, 249, 61]])).toMatchObject({ correct: 1, repeats: 1, repeatHits: 0 })
  })

  it('按事件精确计算时长，单列停唱误响和连续句中断开的时间', () => {
    const ref: Note[] = [
      [100, 220, 60],
      [220, 440, 62],
    ]
    expect(
      compare(ref, [
        [70, 190, 60],
        [245, 450, 62],
      ]),
    ).toMatchObject({
      correct: 2,
      voiced: 340,
      silentInside: 55,
      falseSound: 40,
      broken: 1,
      brokenMs: 55,
      pitchMismatch: 0,
    })
    expect(compare(ref, [[100, 440, 60]])).toMatchObject({
      pitchMismatch: 220,
      missing: 1,
      silentInside: 0,
    })
    expect(
      compare(
        [
          [100, 195, 60],
          [290, 485, 62],
        ],
        [
          [110, 180, 60],
          [300, 490, 62],
        ],
      ).broken,
    ).toBe(0)
  })

  it('分别处理阈值、越界、重叠、空集和无声窗口', () => {
    const a: Note[] = [[100, 211, 59]],
      b: Note[] = [[150, 208, 59]]
    expect(compare(a, b, 50).correct).toBe(1)
    expect(compare(a, b, 49)).toMatchObject({ correct: 0, missing: 1, extra: 1 })
    expect(compare([], b)).toMatchObject({ extra: 1, falseSound: 58 })
    expect(summarize([compare([], [])])).toMatchObject({ f1: null, recall: null, precision: null })
    expect(summarize([compare([], b), compare(a, a)])).toMatchObject({
      precision: 0.5,
      recall: 1,
      f1: 2 / 3,
    })
    expect(() => compare(a, [[1, 0, 61]])).toThrow()
    expect(() =>
      compare(a, [
        [4, 71, 61],
        [69, 120, 61],
      ]),
    ).toThrow()
    expect(() => compare([[10, 70, NaN]], [])).toThrow()
    expect(() => compare(a, b, -1)).toThrow()
  })

  it('不得交叉配对，整曲也不分块重计起音', () => {
    const one = compare(
      [
        [100, 143, 61],
        [143, 185, 63],
      ],
      [
        [100, 143, 63],
        [143, 185, 61],
      ],
    )
    expect(one).toMatchObject({ correct: 1, wrong: 0, missing: 1, extra: 1 })
    const long = Array.from({ length: 8000 }, (_, i): Note => [i * 45, i * 45 + 45, (i % 2) + 60])
    expect(compare(long, long, 75)).toMatchObject({ correct: 8000, missing: 0, extra: 0 })
  })
})
