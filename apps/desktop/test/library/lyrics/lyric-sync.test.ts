import { expect, test } from 'vitest'
import { arrange } from '../../../src/library/score/arrangement'
import { placeLyrics } from '../../../src/lyrics/alignment/ctc'
import { lyricSource } from '../../../src/lyrics/source/source'
import {
  checkedAlignment,
  cueAt,
  entryPrompt,
  lyricTimeline,
  parseLines,
} from '../../../src/lyrics/timing/timeline'
import { lineTiming } from '../../../src/lyrics/timing/lineTiming'

const song = arrange({
  title: '时钟练习',
  author: '自编',
  bpm: 120,
  sections: [{ name: '练习', bars: Array<string>(4).fill('C 1-------') }],
  phrasing: [
    [1000, 1300, 60, 80],
    [1500, 2100, 64, 80],
    [5000, 5300, 60, 80],
    [5400, 6020, 64, 80],
  ],
})
test('前奏中的强起音不带出纯文本，主唱缺少起音时也保留前奏，时间标记仍优先', () => {
  const marked = {
    ...song,
    harmony: song.harmony.map((bar, i) => (i < 2 ? { ...bar, section: '前奏' } : bar)),
  }
  const cues = lyricTimeline(marked, '春风')
  expect(cueAt(cues, 4.99)).toBeUndefined()
  expect(cues.map((c) => c.at)).toEqual([5, 5.4, 6.2])
  expect(lyricTimeline(marked, '春\n风\n暖')[0]!.at).toBe(4)
  expect(lyricTimeline({ ...marked, solo: song.vocal }, '春风')[0]!.at).toBe(4)
  expect(lyricTimeline(marked, '[00:01]春风')[0]!.at).toBe(1)
  expect(cueAt(lyricTimeline(marked, ''), 1)?.missing).toBe(true)
  const old = {
    ...song,
    solo: song.vocal,
    harmony: song.harmony.map((bar, i) => (i === 2 ? { ...bar, lyric: '原词' } : bar)),
  }
  const restored = lyricSource(old, marked)
  expect(lyricTimeline(restored, '春风')).toEqual(cues)
  expect(cueAt(lyricTimeline(restored, ''), 4)?.words.join('')).toBe('原词')
  expect(old.harmony[0]?.section).toBe('练习')
})
test('纯文本跳过前奏，行级 LRC 以行时间为准并按演唱起音切字', () => {
  const plain = lyricTimeline(song, '春风\n春天')
  expect(cueAt(plain, 0.94)).toBeUndefined()
  expect(cueAt(plain, 1.52)?.active).toBe(1)
  expect(cueAt(plain, 3.7)?.words).toEqual([])
  expect(cueAt(plain, 5.4)?.line).toBe(1)
  const timed = lyricTimeline(song, '[00:00.80]春风\n[00:05]春天')
  expect(timed[0]!.at).toBe(0.8)
  expect(timed[1]!.at).toBe(1.5)
  expect(cueAt(timed, 7.6)?.words).toEqual([])
})

test('没有歌词时弹唱按前奏和间奏后的主唱弱起报拍，跳转、暂停和尾奏不误报', () => {
  const marked = arrange({
    title: '报拍',
    author: '自动',
    bpm: 120,
    sections: ['前奏', '主段', '间奏', '主段', '尾奏'].map((name) => ({
      name,
      bars: ['C 1-------'],
    })),
    phrasing: [
      [500, 800, 60, 60],
      [1950, 2250, 62, 80],
      [4250, 4600, 65, 58],
      [6150, 6600, 69, 80],
      [8150, 8350, 62, 50],
    ],
  })
  const prompt = entryPrompt(marked)
  expect(prompt(0)).toBe('还有 4 拍开唱')
  expect(prompt(1.45)).toBe('还有 1 拍开唱')
  expect(prompt(1.95)).toBe('开唱')
  expect(prompt(2.5)).toBeUndefined()
  expect(prompt(5.65)).toBe('还有 1 拍开唱')
  expect(prompt(5.65)).toBe(prompt(1.48))
  expect(prompt(6.15)).toBe('开唱')
  expect(prompt(8.15)).toBeUndefined()
  expect(parseLines('风\n吹\n草\n地', marked).map((l) => l.at)).toEqual([2, 3, 6, 7])
  expect(parseLines('[00:04]有时间的字', marked)[0]?.at).toBe(4)
  expect(entryPrompt(song)(0)).toBeUndefined()
})
test('逐字 LRC 支持偏移、重复句和结束标记，时间不会因切换弹唱谱而重新均分', () => {
  const raw = '[offset:+100]\n[00:01.10][00:05.10]<00:01.10>春<00:01.38>风。<00:02.00>'
  const cues = lyricTimeline(song, raw)
  expect(parseLines(raw, song).map((l) => l.text)).toEqual(['春风。', '春风。'])
  expect(cueAt(cues, 1.27)?.active).toBe(0)
  expect(cueAt(cues, 1.28)?.active).toBe(1)
  expect(cueAt(cues, 1.91)?.words).toEqual([])
  expect(cueAt(cues, 5.29)?.active).toBe(1)
  expect(lyricTimeline({ ...song, solo: song.vocal }, raw, song.solo)).toEqual(cues)
})
test('已标记的末字遇到间奏时跟随延音收尾', () => {
  const cues = lyricTimeline(song, '[00:01]<00:01>春<00:01.50>风\n[00:05]远方')
  expect(cueAt(cues, 2)?.active).toBe(1)
  expect(cueAt(cues, 3.8)?.words).toEqual([])
})
test('中文对齐只添加时间，不改字或标点，重复段和不匹配的反例分开验证', () => {
  const dict = Array.from(
    { length: 1000 },
    (_, i) => (['空', '▁ƍĻŋ', '▁Ɛňį', '▁ƌŊŏ'][i] ?? 'x' + i) + ' ' + i,
  ).join('\n')
  const logp = new Float32Array(160000).fill(-16)
  for (let i = 0; i < 160; i++) logp[i * 1000] = 0
  for (const [i, token] of [
    [15, 1],
    [23, 2],
    [103, 1],
    [111, 2],
  ] as const)
    logp[i * 1000 + token] = 0
  const source = '春风，\n春风。'
  const aligned = placeLyrics(source, dict, logp)!
  expect(aligned).toContain('[00:00.66]<00:00.66>春<00:00.98>风，')
  expect(aligned).toContain('[00:04.18]<00:04.18>春<00:04.50>风。')
  // 第一行后有两次相同的短句，不能因为末尾更清晰就把歌词移到下一段。
  const repeated = new Float32Array(200000).fill(-16)
  for (let i = 0; i < 200; i++) repeated[i * 1000] = 0
  repeated[5 * 1000 + 3] = 0
  for (const [i, token] of [
    [20, 1],
    [27, 2],
    [155, 1],
    [162, 2],
  ] as const)
    repeated[i * 1000 + token] = i < 100 ? -0.55 : 0
  expect(placeLyrics('天\n春风', dict, repeated)).toContain('[00:00.86]')
  expect(placeLyrics('春天天天', dict, logp)).toBeUndefined()
  expect(placeLyrics(aligned, dict, logp)).toBeUndefined()
  expect(placeLyrics('春'.repeat(43), dict, logp)).toBeUndefined()
  expect(placeLyrics(source, dict, new Float32Array(0))).toBeUndefined()
})

test('衬词的备选读音只影响时间，不改写文字或把同一声拖腔亮成好几个字', () => {
  const dict = Array.from(
    { length: 1000 },
    (_, i) => (['空', '▁ƌĶŌ', '▁ƍĩĴ'][i] ?? 'x' + i) + ' ' + i,
  ).join('\n')
  const source = '喔，喔噢。'
  const probs = new Float32Array(40000).fill(-16)
  for (let i = 0; i < 40; i++) probs[i * 1000] = 0
  expect(placeLyrics(source, dict, probs)).toBeUndefined()
  probs[5002] = 0
  probs[5001] = -4.5
  probs[13001] = -0.35
  probs[20001] = 0
  probs[21001] = 0
  expect(placeLyrics(source, dict, probs)).toMatch(
    /^\[00:00\.26\]<00:00\.26>喔，<00:00\.58>喔<00:00\.(86|90)>噢。$/,
  )
})

test('原文和逐字时间分别保存，换词、损坏或已有行标时不会套用过期时间', () => {
  const audio = { ...song, backing: true }
  const text = '春风\n又来。'
  const aligned = '[00:01]<00:01>春<00:01.50>风\n[00:05]<00:05>又<00:05.40>来。'
  expect(checkedAlignment(audio, text, aligned)).toBe(aligned)
  expect(checkedAlignment(song, text, aligned)).toBeUndefined()
  expect(checkedAlignment(audio, '秋风\n又来。', aligned)).toBeUndefined()
  expect(checkedAlignment(audio, '[00:01]春风\n[00:05]又来。', aligned)).toBeUndefined()
  expect(checkedAlignment(audio, text, aligned.replace('00:05.40', '99:00.00'))).toBeUndefined()
  expect(checkedAlignment(audio, text, '[00:01]春风\n[00:05]又来。')).toBeUndefined()
})

test('无模型时换行跟随乐句停顿，前一句拖腔不会拖累整段，长短极不均匀的文本仍有序', () => {
  const phrase = (time: number, n: number) =>
    Array.from({ length: n }, (_, i) => ({ start: time + i * 0.2, end: time + i * 0.2 + 0.18 }))
  const spans = [...phrase(1, 6), ...phrase(3, 4), ...phrase(11, 4)]
  expect(lineTiming(spans, [4, 4, 4])).toEqual([1, 3, 11])
  expect(lineTiming(spans.slice(0, 2), [4, 4, 4])).toBeUndefined()
  const uneven = lineTiming(phrase(0, 330), [
    ...Array<number>(3).fill(42),
    ...Array<number>(240).fill(1),
  ])!
  expect(uneven).toHaveLength(243)
  expect(uneven.every((v, i) => !i || v > uneven[i - 1]!)).toBe(true)
})
