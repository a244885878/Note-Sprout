import { expect, test } from 'vitest'
import { introLine, instrumentalBars, preludeBars } from '../../../src/transcribe/instrument/intro'
import { introReplies } from '../../../src/transcribe/instrument/introReply'
import { restorePhrases, settleRhythm } from '../../../src/transcribe/rhythm/rhythm'
import { phraseEndings } from '../../../src/transcribe/instrument/picking'
import { vocalScore } from '../../../src/transcribe/pipeline/vocalScore'
import { arrange } from '../../../src/library/score/arrangement'
import { pack, unpack } from '../../../../../tools/converter/src/score'
import { lyricTimeline } from '../../../src/lyrics/timing/timeline'
import { harmonyAt, resolveInversion } from '../../../src/transcribe/arrangement/harmony'

function tone(midi: number, i: number) {
  return 0.15 * Math.sin((2 * Math.PI * 440 * 2 ** ((midi - 69) / 12) * i) / 8000)
}
const contour = [60, 64, 67, 64]
const opening = Float32Array.from({ length: 16000 }, (_, i) =>
  tone(contour[Math.floor(i / 4000)]!, i),
)

test('贝斯串音不能压过钢琴的低音，真正的贝斯落键仍能主导判断', () => {
  const keys = Float32Array.from(
    opening,
    (_, i) => tone(43, i) + tone(58, i) + tone(62, i) + 0.4 * tone(65, i),
  )
  const bass = Float32Array.from(keys, (_, i) => tone(38, i))
  const faint = bass.map((v) => 0.003 * v)
  expect(harmonyAt(faint, keys, 0, 2, 'Dm')).toBe('Gm')
  expect(harmonyAt(bass, keys, 0, 2, 'Dm')).toBe('Dm')
})

test('低音走向三音时，保留持续的上方和弦，也能分辨真正的换和弦', () => {
  const chord = (root: number) =>
    Float32Array.from(opening, (_, i) => tone(root, i) + tone(66, i) + tone(69, i))
  const held = chord(62)
  expect(resolveInversion('D', 'F#m', held, 0, 1)).toBe('D')
  expect(resolveInversion('D', 'F#m', chord(61), 0, 1)).toBe('F#m')
  expect(resolveInversion('D', 'Bm', held, 0, 1)).toBe('Bm')
  expect(resolveInversion('D', 'F#m', held, 1.9, 2)).toBe('F#m')
  expect(resolveInversion('D', 'F#m', new Float32Array(8000), 0, 1)).toBe('F#m')
})

test('间奏与轻声进唱分开判断，前后的弱唱和短换气仍是唱段', () => {
  const samples = 16000
  const voice = new Float32Array(14 * samples)
    .fill(0.1)
    .fill(0.04, 3 * samples, 4 * samples)
    .fill(0.001, 4 * samples, 8 * samples)
    .fill(0.04, 8 * samples, 9 * samples)
    .fill(0.001, 11 * samples, 13 * samples)
  const labels = instrumentalBars(voice, 0.25, Array(14).fill('F'), 0)
  expect(labels.flatMap((v, i) => (v ? [i] : []))).toEqual([4, 5, 6, 7])
  expect(labels[4]).toBe('间奏')
})

test('和声成句重复时换一次分解方向，低音、每拍按键数与换气不变，过门后重新起算', () => {
  const line = ['F#m', 'D', 'A', 'E'].map((symbol) => ({
    symbol,
    pattern: 'loop',
    strum: [70, -1, 55, -1, 60, -1, 52, -1],
    beatOffset: 0,
    pitches: [60, null, null, null, null, null, null, null],
    strengths: [67],
  }))
  const song = arrange({
    title: '回句',
    author: '自动',
    bpm: 120,
    sections: [
      {
        name: '强奏段',
        chorus: true,
        bars: [
          ...line,
          ...line,
          ...line,
          { ...line[0], pattern: [54, 0, 57, 0, 61, 0, 54, 0] },
          ...line,
        ],
      },
    ],
  })
  const rows = song.vocal.measures
  const midi = (i: number) => rows[i]!.map((n) => n.key.midi)
  expect(midi(0)).toEqual([54, 61, 57, 54])
  expect(midi(4)).toEqual([54, 57, 61, 57])
  expect(midi(8)).toEqual(midi(0))
  expect(midi(12)).toEqual([54, 57, 61, 54])
  expect(midi(13)).toEqual(midi(0))
  for (let i = 0; i < 4; i++) {
    expect(midi(i)[0]).toBe(midi(i + 4)[0])
    expect(rows[i + 4]!.map((n) => n.offset)).toEqual([0, 2, 4, 6])
    expect(rows[i + 4]![1]!.velocity).toBeLessThan(rows[i]![1]!.velocity)
  }
  expect(arrange(pack(unpack(song))).vocal.notes).toEqual(song.vocal.notes)
})

test('前奏跟随实录旋律，主歌转入三次落键，副歌拓展为四拍，导出再导入能复现指法', () => {
  const length = 16000 * 10
  const harmony = Float32Array.from({ length }, (_, i) =>
    i < opening.length ? opening[i]! : tone(60, i) * (i < 6 * 16000 ? 0.32 : 1),
  )
  const bass = Float32Array.from({ length }, (_, i) => tone(36, i) * (i < 6 * 16000 ? 0.32 : 1))
  const voice = Float32Array.from({ length }, (_, i) => (i < 16000 ? 0 : tone(57, i)))
  const sheet = vocalScore({ voice, harmony, bass, rhythm: bass, tempo: 120 })
  const song = arrange({ ...sheet, title: '试奏', author: '自动' })
  expect(song.harmony[0]!.section).toBe('前奏')
  expect(song.vocal.measures[0]!.map((n) => n.key.midi)).toEqual(contour)
  expect(song.vocal.measures[2]!.map((n) => n.offset)).toEqual([0, 2, 4])
  expect(song.vocal.measures[7]!.map((n) => n.offset)).toEqual([0, 2, 4, 6])
  expect(song.vocal.measures.at(-1)).toHaveLength(1)
  expect(song.vocal.totalSlots).toBe(song.solo.totalSlots)
  expect(arrange(pack(unpack(song))).vocal.notes).toEqual(song.vocal.notes)
  const row = sheet.sections[0]!.bars[0]!
  row.pattern = [1, 2, 3, 4, 5, 6, 7, 8]
  expect(() => arrange({ ...sheet, title: '无效', author: '测试' })).toThrow('弹唱音型')
})

test('弱起保留休止，持续音合并，空白不补入旋律，换一段前奏就换音高', () => {
  const pcm = Float32Array.from(opening, (_, i) => (i < 4000 || i >= 12000 ? 0 : tone(65, i)))
  const [line] = introLine(pcm, [], 0.25, 1, () => 0)
  expect(line!.pattern).toEqual([0, 0, 65, 0, 0, 0, 0, 0])
  expect(line!.strum.slice(3)).toEqual([-1, -1, -1, 0, 0])
  expect(preludeBars(pcm, [{ start: 0, end: 1, midi: 65 }], 0.25)).toBe(0)
})

test('分轨低音先进入时强拍保留根音，上方拨弦不抢拍，空贝斯不补根音', () => {
  const guitar = Float32Array.from(opening, (_, i) => (i < 4000 ? 0 : tone(64, i)))
  const bass = Float32Array.from(guitar, (_, i) => (i < 2000 ? 0 : tone(45, i)))
  const pattern = () =>
    introLine(guitar, [], 0.25, 1, () => 0, 0, { bass, offset: 1, roots: [45] })[0]!.pattern
  expect(pattern().slice(0, 3)).toEqual([0, 57, 64])
  bass.fill(0)
  expect(pattern().slice(0, 3)).toEqual([0, 0, 64])
})

test('低八度根音新起奏可压过弱拨弦，但持续低音和强旋律不让位', () => {
  const pick = (start: number, volume: number) => {
    const bass = Float32Array.from(opening, (_, i) =>
      i < start ? 0 : tone(30, i) + 0.35 * tone(42, i),
    )
    const keys = Float32Array.from(opening, (_, i) =>
      i < 2000 ? 0 : i < 4000 ? volume * tone(57, i) : 0.33 * tone(59, i),
    )
    return introLine(keys, [], 0.25, 1, () => 0, 0, { bass, offset: 1, roots: [42] })[0]!.pattern[1]
  }
  expect(pick(2000, 0.19)).toBe(54)
  expect(pick(0, 0.19)).toBe(57)
  expect(pick(2000, 1)).toBe(57)
})

test('间奏里的高声部必须反复成句，强基音、孤立泛音和低电平串音不抬八度', () => {
  const step = 0.2
  const length = 24 * 1600
  const harmony = Float32Array.from({ length }, (_, i) => tone(55, i))
  const notes = [8, 16].flatMap((slot) =>
    contour.map((midi, j) => ({
      midi: midi - 5,
      start: (slot + 5 + j) * step,
      end: (slot + 6 + j) * step,
    })),
  )
  const signal = (base: number, high: number) =>
    Float32Array.from(harmony, (_, i) => {
      const note = notes.find((n) => n.start <= i / 8000 && n.end > i / 8000)
      return note ? base * tone(note.midi, i) + high * tone(note.midi + 12, i) : 0
    })
  const voice = signal(0.07, 0.85)
  const picks = (samples: Float32Array, length = 16) =>
    introReplies(samples, harmony, notes, step, 8, length)
  expect(picks(voice, 8).size).toBe(0)
  expect(picks(signal(1, 0.8)).size).toBe(0)
  expect(picks(signal(0, 0.15)).size).toBe(0)
  expect([...picks(voice).keys()]).toEqual([5, 6, 7, 8, 13, 14, 15])
  const bars = introLine(harmony, notes, step, 2, () => 0, 1, undefined, undefined, voice)
  for (const bar of bars)
    expect(bar.pattern.slice(5)).toEqual(contour.slice(0, 3).map((k) => k + 7))
  expect(bars[1]!.pattern[0]).toBe(contour[3]! + 7)
  expect(bars[0]!.pattern[0]).toBe(55)
})

test('换气时少弹最后一下，保留换和弦、弱起和已有器乐旋律', () => {
  const bars = ['A', 'E/D', 'G', 'D', 'C'].map((symbol, i) => ({
    symbol,
    chorus: i >= 3,
    pattern: i === 2 ? [0, 60, 0, 64, 0, 65, 0, 0] : ('loop' as const),
    strum: [0, 69, -1, 57, -1, 62, -1, i >= 3 ? 56 : -1],
  }))
  const notes = bars.map((_, i) => ({ midi: 60, start: i * 2 + 0.23, end: i * 2 + 1.1 }))
  phraseEndings(bars, notes, 0.25, 1)
  const attacks = bars.map((b) => b.strum.flatMap((n, i) => (n > 0 ? [i] : [])))
  expect(attacks).toEqual([
    [1, 3],
    [1, 3, 5],
    [1, 3, 5],
    [1, 3, 5],
    [1, 3, 5],
  ])
})

test('成段的弱采样与和声重复才算过门，普通换气不改段落，纯文本歌词不给间奏落字', () => {
  const sections = ['C', 'Dm', 'G', 'C']
  const voice = new Float32Array(16 * 16000)
    .fill(0.15)
    .fill(0.015, 0, 4 * 16000)
    .fill(0.02, 8 * 16000, 12 * 16000)
    .fill(0, 13 * 16000, 14 * 16000)
  const labels = instrumentalBars(
    voice,
    0.25,
    [...sections, ...sections, ...sections, ...sections],
    4,
  )
  expect(labels.slice(8, 12)).toEqual(Array(4).fill('间奏'))
  expect(labels[13]).toBe('')
  const song = arrange({
    title: '测试',
    author: '自动',
    bpm: 120,
    sections: labels.map((name) => ({ name: name || '主段', bars: ['C 1-------'] })),
    phrasing: labels.map((_, i) => [i * 2000, i * 2000 + 500, 60, 70]),
  })
  const first = lyricTimeline(song, Array(8).fill('字').join('\n')).filter((c) => c.words.length)
  expect(first.map((c) => c.at)).toEqual([8, 10, 12, 14, 24, 26, 28, 30])
  expect(lyricTimeline(song, '[00:17.10]字')[0]!.at).toBe(17.1)
})

test('已知重复句也必须有本次元音证据才能补音，不能填平静音', () => {
  const notes = Array.from({ length: 32 }, (_, i) => ({
    start: i * 0.25,
    end: i * 0.25 + 0.19,
    midi: contour[i % 4]!,
  })).filter((_, i) => i !== 23)
  const pcm = new Float32Array(64000),
    levels = new Float32Array(800).fill(0.12),
    pitch = new Float32Array(800)
  expect(restorePhrases(notes, 120, pcm, levels, pitch)).toEqual(notes)
  for (let i = 23 * 2000; i < 23 * 2000 + 1000; i++) pcm[i] = tone(64, i)
  const result = restorePhrases(notes, 120, pcm, levels, pitch)
  expect(result).toHaveLength(32)
  expect(result[23]!.midi).toBe(64)
  expect(Math.abs(result[23]!.start - 5.75)).toBeLessThan(0.04)
})
test('稳定的局部节奏只收拢轻微偏移，不移动第一音、换气后起拍和整句结束', () => {
  const notes = Array.from({ length: 25 }, (_, i) => ({
    start: i * 0.25 + (i === 10 ? 0.05 : 0),
    end: (i + 1) * 0.25,
    midi: 60,
  }))
  notes[15]!.end -= 0.25
  notes[15]!.start -= 0.1
  notes[14]!.end -= 0.1
  settleRhythm(notes, 120)
  expect(notes[0]!.start).toBe(0)
  expect(notes[10]!.start).toBeLessThan(2.55)
  expect(notes[10]!.start).toBeGreaterThan(2.5)
  expect(notes[16]!.start).toBe(4)
  expect(notes.at(-1)!.end).toBe(6.25)
  expect(notes.every((n, i) => n.start >= (notes[i - 1]?.end ?? 0) && n.end > n.start)).toBe(true)
})
