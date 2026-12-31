import { expect, it } from 'vitest'
import {
  mixTrack,
  optionsFor,
  clearMix,
  setMix,
  singingBand,
} from '../../../electron/renderer/singing/playback/live'
import { isPreview } from '../../../electron/host/preview/previewRequest'
import {
  support,
  passage,
  sections,
  lanes,
} from '../../../electron/renderer/singing/arrangement/arrange'
import { makeScores, type Harmony } from '../../../src/library/score/arrangement'
import type { Bar } from '../../../src/library/score/score'
const bar: Bar = [[60, null, null, null, null, null, null, null], [65]]
const phrase: Harmony = { chords: ['C', 'F'], section: '主歌', beatOffset: 3, chorus: false }
const fixture = (tempo = 120) =>
  makeScores(
    [bar, bar, bar, bar],
    [{ ...phrase, section: '前奏' }, phrase, { ...phrase, section: '副歌', chorus: true }, phrase],
    tempo,
  )
it('尊重强拍偏移与末小节和弦变化，节奏不抢到弱起前，副歌有自己的低音与鼓点', () => {
  const source = fixture()
  const before = JSON.stringify(source)
  const track = support(source)
  expect(track.slice(0, 3).flat()).toEqual([])
  expect(track[3]?.find((h) => h.part === 'bass')?.midi).toBe(36)
  expect(track[7]?.find((h) => h.part === 'bass')?.midi).toBe(41)
  expect(track[31]?.find((h) => h.part === 'bass')?.midi).toBe(41)
  expect(track[31]?.filter((h) => h.part === 'chord').map((h) => h.midi)).toEqual([60, 65, 69])
  expect(track[16]?.some((h) => h.part === 'kick')).toBe(false)
  expect(track[24]?.some((h) => h.part === 'kick')).toBe(true)
  expect(track[26]?.some((h) => h.part === 'bass')).toBe(true)
  for (const [i, events] of track.entries())
    for (const e of events) expect(e.slots + i).toBeLessThanOrEqual(track.length)
  expect(JSON.stringify(source)).toEqual(before)
  expect(sections(source.harmony).map((o) => o.value)).toEqual([0, 1, 2, 3])
})
it('整小节休止时保留空白，不让上一小节的和声拖进来', () => {
  const silent = { ...phrase, strum: [0, -1, -1, -1, -1, -1, -1, -1] }
  const source = makeScores([bar, bar, bar], [phrase, silent, phrase], 120)
  const track = support(source)
  expect(track.slice(8, 19).flat()).toEqual([])
  for (const [i, hits] of track.slice(0, 8).entries())
    for (const hit of hits) expect(i + hit.slots).toBeLessThanOrEqual(8)
  expect(() => support({ ...source, harmony: [] })).toThrow()
})
it('每个起点都生成有界、同长且可验证的四个声部，只从弹唱谱取示范音', () => {
  for (const bpm of [40, 136, 152, 200]) {
    const source = fixture(bpm)
    const track = support(source)
    for (let i = 0; i < 4; i++) {
      const { frames, groups, offset } = passage(source, track, i)
      expect(frames).toBeLessThanOrEqual(16 * 48000)
      expect(frames - offset).toBe(Math.round(((Math.min(2, 4 - i) * 240) / bpm + 0.5) * 48000))
      for (const lane of lanes) expect(isPreview({ frames, notes: groups[lane] })).toBe(true)
      const hand = groups.hand.filter((n) => Math.round(n.at * 48000) >= offset)
      expect(hand.map((n) => n.midi)).toEqual(
        source.vocal.measures
          .slice(i, i + 2)
          .flat()
          .map((n) => n.key.midi),
      )
      expect(groups.chord.every((n) => n.tone === 'epiano')).toBe(true)
      expect(groups.bass.every((n) => n.tone === 'bass')).toBe(true)
      expect(groups.beat.every((n) => ['kick', 'snare', 'hat'].includes(n.tone))).toBe(true)
    }
    expect(() => passage(source, track, 4)).toThrow()
  }
})
it('伴奏试听不启用钢琴实验，不接受任意音色和外部样本', () => {
  const source = fixture()
  const { groups, frames } = passage(source, support(source), 0)
  const note = groups.bass[0]!
  expect(isPreview({ frames, notes: [note], piano: 'original' })).toBe(false)
  expect(isPreview({ frames, notes: [{ ...note, tail: 0.3 }], piano: 'original' })).toBe(false)
  expect(isPreview({ frames, notes: [{ ...note, tone: 'unknown' }] })).toBe(false)
  expect(
    isPreview({
      frames,
      notes: [note],
      recordings: [{ key: 60, channels: 1, pcm: new Uint8Array(4800) }],
    }),
  ).toBe(false)
})

it('只把辅助声部送去实时演奏，按振幅折算力度，对另一个版本隔离', () => {
  const source = fixture(),
    other = fixture()
  const track = support(source)
  const levels = { hand: 0, chord: 0, bass: 50, beat: 100 }
  const next = mixTrack(track, levels)
  expect(next.flat().some((t) => t.part === 'chord')).toBe(false)
  const bass = (events: typeof track) => events.flat().find((hit) => hit.part === 'bass')!.level
  expect((bass(next) / bass(track)) ** 1.3).toBeCloseTo(0.5, 10)
  expect(next[3]!.find((h) => h.part === 'kick')).toEqual(track[3]!.find((h) => h.part === 'kick'))
  expect(mixTrack(track, { ...levels, hand: 100 })).toEqual(next)
  expect(() => setMix(source.vocal, track, { ...levels, beat: 0, bass: 0 })).toThrow()
  expect(() => setMix(source.vocal, track, { ...levels, beat: NaN })).toThrow()
  setMix(source.vocal, track, levels)
  expect(optionsFor(source.vocal)?.track).toEqual(next)
  expect(optionsFor(other.vocal)).toBeUndefined()
  const scheduled: string[] = []
  const stopped: string[] = []
  const band = singingBand(source.vocal, (hit) => {
    scheduled.push(hit.part)
    return () => {
      stopped.push(hit.part)
    }
  })!
  // 取消面板设置只影响下一次启播。进行中的播放仍由已有时钟负责收尾。
  clearMix(source.vocal)
  expect(optionsFor(source.vocal)).toBeUndefined()
  band.schedule(0, 3, 0.25)
  expect(scheduled).toEqual(['kick', 'hat', 'bass'])
  band.reset()
  expect(stopped).toEqual(scheduled)
  expect(singingBand(source.vocal, () => () => {})).toBeUndefined()
})
