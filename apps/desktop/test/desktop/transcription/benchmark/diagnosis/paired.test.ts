import { describe, expect, it } from 'vitest'
import type { Trial } from '../experiment'
import { diagnose } from './paired'

const sample = (): Trial => ({
  reference: [
    [80, 180, 63],
    [200, 290, 65],
    [300, 480, 65],
    [500, 660, 58],
  ],
  tracks: {
    base: [
      [80, 180, 63],
      [200, 480, 65],
      [500, 660, 59],
    ],
    test: [
      [80, 180, 62],
      [195, 295, 65],
      [300, 480, 65],
      [570, 660, 58],
    ],
  },
  sections: [
    { start: 0, end: 250, kind: 'active' },
    { start: 250, end: 700, kind: 'slow' },
  ],
})

describe('同一参照起音的得失', () => {
  it('统计找回和新丢的音，延后才到位仍记漏音', () => {
    const { trusted: r } = diagnose([sample()], 'base', 'test')
    expect(r.transitions.correct).toEqual({ correct: 1, wrong: 1, missing: 0 })
    expect(r.transitions.wrong.missing).toBe(1)
    expect(r.transitions.missing.correct).toBe(1)
    expect(r.midpoint.wrong.adjacent).toBe(1)
    expect(r.midpoint.missing.correct).toBe(1)
    expect(r.after.extra).toBe(1)
    expect(r.before.correct).toEqual(r.after.correct)
    expect(r.adjacentWrong).toBe(1)
  })
  it('争议区会切断可用时段，相邻普通窗口不切断', () => {
    const a = sample()
    a.sections[1]!.ignore = [[580, 600]]
    const { trusted, all } = diagnose([a], 'base', 'test')
    expect(trusted.midpoint.missing.excluded).toBe(1)
    expect(all.midpoint.missing.correct).toBe(1)
    a.sections = [
      { start: 0, end: 580, kind: 'a' },
      { start: 580, end: 710, kind: 'b' },
    ]
    expect(diagnose([a], 'base', 'test').trusted.midpoint.missing.correct).toBe(1)
  })
  it('静音、远离目标的音与中点恰逢换键分别计数，诊断不能重复配对', () => {
    const a = sample()
    a.tracks.test = [
      [80, 100, 61],
      [110, 130, 60],
      [200, 400, 65],
      [500, 660, 70],
    ]
    const r = diagnose([a, a], 'base', 'test').trusted
    expect(r.midpoint.wrong.silent).toBe(2)
    expect(r.midpoint.wrong.other).toBe(2)
    expect(r.midpoint.missing.correct).toBe(2)
    expect(r.after.expected).toBe(8)
    expect(r.after.extra).toBe(2)
    expect(r.after.wrong).toBe(4)
  })
  it('只在原参照有声时比较两版发声的交集，包含窗口前开始的延音', () => {
    const s: Trial = {
      reference: [
        [0, 100, 50],
        [140, 200, 60],
      ],
      tracks: {
        a: [
          [0, 60, 50],
          [60, 200, 58],
        ],
        b: [
          [15, 40, 51],
          [70, 160, 50],
          [175, 195, 60],
        ],
      },
      sections: [
        { kind: 'x', start: 10, end: 180, ignore: [[25, 35]] },
        { kind: 'y', start: 180, end: 200 },
      ],
    }
    const { trusted, all } = diagnose([s], 'a', 'b')
    expect(trusted.voicedMs.correct).toEqual({ correct: 0, wrong: 15, silent: 25 })
    expect(trusted.voicedMs.wrong).toEqual({ correct: 50, wrong: 20, silent: 30 })
    expect(all.voicedMs.correct.wrong).toBe(25)
    expect(trusted.voicedMs.silent.silent).toBe(0)
    const back = diagnose([s], 'b', 'a').trusted
    expect(back.voicedMs.silent.correct).toBe(25)
    expect(back.voicedMs.correct.wrong).toBe(50)
  })

  it('两版都未起音的片段同样计入，两版都响时不挤占参照休止', () => {
    const s: Trial = {
      reference: [[190, 310, 60]],
      tracks: {
        a: [],
        b: [
          [50, 100, 60],
          [200, 250, 61],
        ],
      },
      sections: [{ kind: 'x', start: 0, end: 400 }],
    }
    const { trusted } = diagnose([s], 'a', 'b')
    expect(trusted.voicedMs.silent).toEqual({ correct: 0, wrong: 50, silent: 70 })
    expect(trusted.after.falseSound).toBe(50)
  })

  it('输出不携带原始时码、音符、录音名或分组名', () => {
    const a = sample()
    a.sections[0]!.kind = '只供本机'
    a.tracks['本机名称'] = a.tracks.base!
    const json = JSON.stringify(diagnose([a], '本机名称', 'test'))
    expect(json).not.toMatch(/只供本机|本机名称|\[80,180,63\]/)
  })
  it('拒绝空输入、漏测、同版自比、错位时间轴和非法窗口', () => {
    const a = sample()
    expect(() => diagnose([], 'base', 'test')).toThrow()
    expect(() => diagnose([a], 'base', 'absent')).toThrow()
    expect(() => diagnose([a], 'test', 'test')).toThrow()
    a.tracks.test = [
      [100, 160, 63],
      [155, 180, 60],
    ]
    expect(() => diagnose([a], 'base', 'test')).toThrow()
    expect(() => diagnose([{ ...sample(), sections: [] }], 'base', 'test')).toThrow()
  })
})
