import { expect, test } from 'vitest'
import { arrange } from '../../src/library/arrangement'
import { placeLyrics } from '../../src/lyrics/alignment/ctc'
import { cueAt, lyricTimeline, parseLines } from '../../src/lyrics/timeline'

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
