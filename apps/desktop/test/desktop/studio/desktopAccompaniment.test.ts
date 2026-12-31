import { drums } from '../../../electron/renderer/singing/analysis/attacks'
import { calibrate } from '../../../electron/renderer/singing/analysis/ensemble'
import { attach, sourceParts } from '../../../electron/renderer/singing/arrangement/attach'
import { describe, expect, it } from 'vitest'
import { arrange } from '../../../src/library/score/arrangement'
import {
  support,
  passage,
  initial,
  accompanimentNote,
} from '../../../electron/renderer/singing/arrangement/arrange'
import { setMix, singingBand, clearMix } from '../../../electron/renderer/singing/playback/live'
import type { Stems, vocalScore } from '../../../src/transcribe/pipeline/vocalScore'

function silent() {
  return new Float32Array(8 * 8000)
}
function tone(out: Float32Array, from: number, to: number, hz: number, gain: number, end = gain) {
  for (let i = Math.round(8 * from); i < Math.round(8 * to); i++) {
    const level = gain + ((end - gain) * (i / 8 - from)) / (to - from)
    out[i]! += level * Math.sin((2 * Math.PI * hz * i) / 8000)
  }
}
function material() {
  const voice = silent(),
    bass = silent(),
    harmony = silent(),
    rhythm = silent()
  tone(harmony, 0, 4000, 261.63, 0.14)
  tone(harmony, 0, 4000, 329.63, 0.12)
  tone(harmony, 0, 4000, 392, 0.16)
  tone(harmony, 6000, 8000, 261.63, 0.085)
  tone(bass, 2185, 2775, 82.407, 0.22)
  tone(bass, 3030, 3930, 98, 0.19)
  tone(rhythm, 2190, 2290, 75, 0.43, 0)
  tone(rhythm, 3115, 3205, 191, 0.36, 0)
  tone(rhythm, 3840, 3890, 3100, 0.18, 0)
  const stems: Stems = { bass, voice, harmony, rhythm, detected: new Float32Array(10) }
  const bars = [0, 1, 2, 3].map((i) => ({
    symbol: 'C',
    pattern: 'loop' as const,
    beatOffset: 0,
    carry: 0,
    chorus: false,
    strum: i === 2 ? [0, 0, 0, 0, 0, 0, 0, 0] : [72, -1, 49, -1, 58, -1, -1, -1],
    pitches: [60, null, null, null, null, null, null, null],
    strengths: [65],
  }))
  const sheet: ReturnType<typeof vocalScore> = {
    bpm: 120,
    sections: [{ name: '测试', chorus: false, bars }],
    phrasing: [[0, 400, 60, 60]],
    expression: [],
    vocalAnalysis: 'swift-27',
  }
  return { stems, sheet }
}

function result() {
  const { stems, sheet } = material()
  const update = calibrate(sheet, stems)
  const song = arrange({ ...update, title: '隔离试验', author: '测试' })
  if ('accompaniment' in update) attach(song, update.accompaniment)
  return { song, sheet, update }
}

describe('分轨后的弹唱编配', () => {
  it('前奏没有鼓和低音，出现时保留原录音切分与低音转位，停奏仍留白', () => {
    const { song } = result()
    const track = support(song)
    const { groups } = passage(song, track, 0)
    expect(groups.beat.filter((n) => n.at < 2)).toHaveLength(0)
    expect(groups.bass.filter((n) => n.at < 2)).toHaveLength(0)
    expect(groups.bass.map((n) => n.midi)).toEqual([40, 43])
    expect(Math.abs(groups.bass[0]!.at - 2.185)).toBeLessThan(0.05)
    const kick = groups.beat.find((n) => n.tone === 'kick')
    expect(kick).toBeDefined()
    expect(Math.abs(kick!.at - 2.19)).toBeLessThan(0.04)
    expect(groups.beat.some((n) => n.tone === 'snare' && Math.abs(n.at - 3.115) < 0.04)).toBe(true)
    expect(groups.beat.some((n) => n.tone === 'hat' && Math.abs(n.at - 3.84) < 0.04)).toBe(true)
    expect(track.slice(16, 24).flat()).toHaveLength(0)
  })
  it('只更新自动弹唱声部，主唱逐音谱、表情、前奏和原对象保持不变', () => {
    const { sheet, stems } = material()
    const intro = sheet.sections[0]!.bars[0]!
    intro.pattern = [60, 0, 64, 0, 67, 0, 0, 0]
    const before = structuredClone(sheet)
    const update = calibrate(sheet, stems)
    expect(sheet).toEqual(before)
    expect(update.phrasing).toBe(sheet.phrasing)
    expect(update.expression).toBe(sheet.expression)
    expect(update.bpm).toBe(sheet.bpm)
    expect(update.sections[0]!.bars[0]).toEqual(intro)
    const grid = (s: typeof sheet) =>
      s.sections.flatMap((sec) => sec.bars.map((b) => [b.pitches, b.strengths]))
    expect(grid(update)).toEqual(grid(sheet))
    expect('accompanimentVersion' in update && update.accompanimentVersion).toBe(1)
    expect(update.sections[0]!.bars[1]!.pattern).not.toBe('loop')
  })
  it('单一混合伴奏、旧谱恢复和不完整的分轨保持原状', () => {
    const { sheet, stems } = material()
    for (const input of [
      { ...stems, bass: stems.harmony },
      { ...stems, isolatedChords: [] },
      { ...stems, detected: undefined },
      { ...stems, rhythm: new Float32Array(11) },
      { ...stems, bass: silent(), harmony: silent() },
    ])
      expect(calibrate(sheet, input)).toBe(sheet)
    stems.rhythm[1600] = NaN
    expect(calibrate(sheet, stems)).toBe(sheet)
  })
  it('核对半小节换和弦，稳定和声下的低音转位不应改写和弦', () => {
    const { sheet, stems } = material()
    stems.harmony.fill(0)
    for (const f of [261.63, 329.63, 392]) tone(stems.harmony, 0, 3000, f, 0.11)
    for (const f of [261.63, 349.228, 440]) tone(stems.harmony, 3000, 4000, f, 0.11)
    stems.bass.fill(0)
    tone(stems.bass, 2000, 3000, 82.407, 0.2)
    tone(stems.bass, 3000, 4000, 87.31, 0.2)
    const x = calibrate(sheet, stems)
    expect(x.sections[0]!.bars[1]!.symbol).toBe('C/F')
  })
  it('无鼓的轻伴奏不加节拍，不用低音串音造贝斯，持续和弦只起一次', () => {
    const { sheet, stems } = material()
    stems.rhythm.fill(0)
    stems.bass.fill(0)
    tone(stems.bass, 2100, 2750, 110, 0.001)
    const update = calibrate(sheet, stems)
    if (!('accompaniment' in update)) throw new Error('没有保留原曲和声')
    expect(update.accompaniment.beat).toEqual([])
    expect(update.accompaniment.bass).toEqual([])
    expect(update.accompaniment.chord.filter((c) => c[0] < 2000)).toHaveLength(1)
  })
  it('省略不完整、越界或与曲谱不配套的辅助声部，保留原有可演奏的谱', () => {
    const { song, update } = result()
    const p = sourceParts(song.vocal)!
    const tests = [
      { ...p, bpm: 119 },
      {
        ...p,
        beat: [
          [0, 20, 0, 0],
          [0, 80, 40, 0],
        ],
      },
      { ...p, bass: [[0, 8001, 36, 67]] },
      {
        ...p,
        bass: [
          [0, 1000, 24, 45],
          [999, 900, 25, 44],
        ],
      },
      { ...p, symbols: [] },
      { ...p, chord: [[10, 450, 'bad', 10]] },
      { ...p, hand: [[0, NaN, 60]] },
      { ...p, hand: [[1, 250, 28]] },
    ]
    for (const x of tests) {
      const source = arrange({ ...update, title: '测试', author: '试验' })
      const before = JSON.stringify(source.vocal)
      attach(source, x)
      expect(sourceParts(source.vocal)).toBeUndefined()
      expect(JSON.stringify(source.vocal)).toBe(before)
    }
  })
  it('预览和实弹按相同的起音和时长换算速度，选点不补弹前面的鼓点', () => {
    const { song } = result()
    const { vocal } = song
    const track = support(song)
    const preview = passage(song, track, 0)
    expect(vocal.precise).toBe(true)
    expect(vocal.notes.filter((n) => n.tied)).toEqual([])
    const keys = vocal.notes.filter((n) => !n.rest && n.start < 16).map((n) => n.key.midi)
    expect(preview.groups.hand.map((n) => n.midi)).toEqual(keys)
    expect(singingBand(vocal, () => () => {})).toBeUndefined()
    setMix(vocal, track, initial)
    for (const speed of [1, 0.5, 1.5]) {
      const events: { at: number; duration: number; key: number }[] = []
      const band = singingBand(vocal, (hit, time, seconds) => {
        if (hit.part === 'bass')
          events.push({ at: time + hit.delay, duration: hit.slots * seconds, key: hit.midi })
        return () => {}
      })!
      const dt = vocal.eighth / speed
      band.setPitch(1)
      for (let now = 0; now < 16 * dt; now += 0.02) band.schedule(now, now / dt, dt, 16)
      expect(events).toHaveLength(preview.groups.bass.length)
      for (const [i, n] of preview.groups.bass.entries()) {
        expect(events[i]!.at * speed).toBeCloseTo(n.at, 6)
        expect(events[i]!.duration * speed).toBeCloseTo(n.duration, 6)
        expect(events[i]!.key).toBe(n.midi + 1)
      }
      events.length = 0
      band.reset(11.5)
      band.schedule(0, 11.5, dt, 16)
      band.schedule(0.3, 11.5 + 0.3 / dt, dt, 16)
      expect(events.map((n) => n.key)).toEqual([44])
    }
    clearMix(vocal)
  })
  it('同一和弦持续跨过小节线时不重敲，真实再起音和停顿后才重弹', () => {
    const { sheet, stems } = material()
    stems.bass.fill(0)
    stems.rhythm.fill(0)
    const held = calibrate(sheet, stems)
    if (!('accompaniment' in held)) throw Error('缺少弹唱声部')
    expect(held.accompaniment.chord.filter((c) => c[0] < 4000)).toHaveLength(1)
    expect(held.accompaniment.chord[0]![1]).toBeGreaterThan(3650)
    expect(held.accompaniment.chord.some((c) => c[0] >= 5900)).toBe(true)
    stems.harmony.fill(0, 1840 * 8, 2000 * 8)
    const again = calibrate(sheet, stems)
    if (!('accompaniment' in again)) throw Error('缺少弹唱声部')
    expect(again.accompaniment.chord.filter((c) => c[0] < 4000)).toHaveLength(2)
  })
  it('辅助和弦必须与对应拍的和弦一致，仅检查和弦名合法还不够', () => {
    const { song, update } = result()
    const p = sourceParts(song.vocal)!
    const source = arrange({ ...update, title: '测试', author: '试验' })
    attach(source, { ...p, chord: [[0, 450, 'F#', 50]] })
    expect(sourceParts(source.vocal)).toBeUndefined()
  })
  it('跨过选点的贝斯与和弦从原采样位置续播，不补先前的鼓', () => {
    const { sheet, song } = result()
    const target = arrange({ ...sheet, title: '测试', author: '试验' })
    const p = sourceParts(song.vocal)!
    const key = target.vocal.notes.find((n) => !n.rest)!.key.midi
    attach(target, {
      ...p,
      symbols: ['C', 'C', 'C', 'C'],
      hand: [[0, 0, key]],
      bass: [[0, 4000, 40, 70]],
      chord: [[0, 2200, 'C', 50]],
      beat: [[1920, 70, 0, 0]],
    })
    expect(sourceParts(target.vocal)).toBeDefined()
    const track = support(target)
    const preview = passage(target, track, 1)
    expect(preview.groups.bass).toHaveLength(1)
    setMix(target.vocal, track, initial)
    const got: ReturnType<typeof accompanimentNote>[] = []
    const band = singingBand(target.vocal, (hit, time, dt) => {
      got.push(accompanimentNote(hit, time, dt))
      return () => {}
    })!
    band.reset(8)
    band.schedule(0, 8, 0.25)
    expect(got.filter((n) => n.tone === 'bass')).toMatchObject([{ at: 0, offset: 2, duration: 2 }])
    expect(got.filter((n) => n.tone === 'epiano')).toHaveLength(3)
    expect(got.some((n) => n.tone === 'kick')).toBe(false)
    got.length = 0
    band.reset(0)
    band.schedule(30, 11, 0.5)
    expect(got).toMatchObject([{ tone: 'bass', at: 30, offset: 5.5, duration: 2.5 }])
    clearMix(target.vocal)
  })
  it('小节内同刻起音只在当前键触发，跟练前一键不能提前带出鼓点', () => {
    const { sheet, song } = result()
    const target = arrange({ ...sheet, title: '测试', author: '试验' })
    const p = sourceParts(song.vocal)!
    const first = target.vocal.notes.find((n) => n.start === 8)!
    const at = 1.94
    attach(target, {
      ...p,
      symbols: ['C', 'C', 'C', 'C'],
      hand: [[8, 2000, first.key.midi]],
      bass: [],
      chord: [],
      beat: [
        [2100, 55, 0, 0],
        [2190, 72, 0, 0],
      ],
    })
    expect(sourceParts(target.vocal)).toBeDefined()
    const track = support(target)
    setMix(target.vocal, track, initial)
    const log: number[] = []
    const band = singingBand(target.vocal, (_hit, t) => {
      log.push(t)
      return () => {}
    })!
    const pos = 2.19 / 0.25
    band.reset(pos)
    band.schedule(0, pos, 0.25)
    expect(log).toEqual([0])
    // 正在响的鼓没有调性。落在同一拍的移调、变速都不能触发第二次。
    band.setPitch(2)
    band.schedule(0, pos, 0.25)
    band.setSpeed(2, 0)
    band.schedule(0, pos, 0.125)
    expect(log).toEqual([0])
    log.length = 0
    band.reset(at / 0.25)
    band.schedule(0, at / 0.25, 0.25, pos)
    expect(log).toHaveLength(1)
    expect(log[0]).toBeCloseTo(0.16)
    band.schedule(0.25, pos, 0.25, 12)
    expect(log).toHaveLength(2)
    expect(log[1]).toBeCloseTo(0.25)
    clearMix(target.vocal)
  })
  it('右手等响换音按实际起音演奏，不重新敲持续和弦', () => {
    const { sheet, stems } = material()
    stems.harmony.fill(0)
    stems.bass.fill(0)
    stems.rhythm.fill(0)
    tone(stems.harmony, 0, 550, 400, 0.14)
    tone(stems.harmony, 550, 8000, 500, 0.14)
    const update = calibrate(sheet, stems)
    if (!('accompaniment' in update)) throw Error('未还原弹唱')
    const next = update.accompaniment.hand.find(([slot]) => slot === 2)!
    expect(Math.abs(next[1] - 550)).toBeLessThanOrEqual(10)
    const held = update.accompaniment.hand.find(([slot]) => slot === 4)!
    expect(Math.abs(held[1] - 1000)).toBeLessThanOrEqual(10)
    expect(update.accompaniment.chord.filter(([at]) => at < 1000)).toHaveLength(1)
  })
  it('有响亮底鼓时仍能保留独立的弱踩镲，不把连续的高频串音切成一串鼓点', () => {
    const signal = silent()
    for (let at = 0; at < 3000; at += 500) tone(signal, at, at + 180, 65, 0.9, 0)
    tone(signal, 3575, 3640, 2800, 0.009, 0)
    tone(signal, 4100, 5500, 2800, 0.0008)
    const beats = drums(signal)
    const light = beats.filter((b) => b[0] > 3400)
    expect(light).toHaveLength(1)
    expect(Math.abs(light[0]![0] - 3575)).toBeLessThan(25)
    expect(light[0]![3]).toBeGreaterThan(0)
  })
})
