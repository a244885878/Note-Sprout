import { afterEach, expect, test, vi } from 'vitest'
import { arrange } from '../../src/library/arrangement'
import { embeddedText, savedText } from '../../src/lyrics/source'
import {
  cueAt,
  instrumentalLabel,
  lyricGap,
  lyricClock,
  lyricTimeline,
  parseLines,
} from '../../src/lyrics/timeline'
import { createPlayback } from '../../src/piano/playback'

const song = arrange({
  title: '音阶',
  author: '自编',
  bpm: 120,
  phraseSizes: [3, 4, 0],
  sections: [{ name: '练习', bars: ['C 12345-3-', 'F/G 4-65432-', 'C 1-------'] }],
})
afterEach(() => vi.unstubAllGlobals())

test('练唱按小节落字，数字、缺词、英文、标点和间奏有各自的显示位置', () => {
  const cues = lyricTimeline(song, '今天呀，\n去看小花。')
  expect(cueAt(cues, 0)?.words.join('')).toBe('今天呀')
  expect(cueAt(cues, 0.5)?.active).toBe(1)
  expect(cueAt(cues, 2)?.words.join('')).toBe('去看小花')
  expect(cueAt(cues, 4)?.words).toEqual([])
  expect(cueAt(lyricTimeline(song, ''), 0.25)).toMatchObject({
    missing: true,
    words: [],
    active: -1,
  })
  expect(cueAt(lyricTimeline(song, 'Hello, world!'), 0)?.words).toEqual(['Hello, ', 'world!'])
  expect(cueAt(lyricTimeline(song, '一二三\n456'), 3)?.words).toEqual(['4', '5', '6'])
})
test('LRC 时间不依赖弹唱和独奏指法，支持多时间标记、偏移、前奏和纯音乐段', () => {
  const cues = lyricTimeline(song, '[ti:练习]\n[offset:100]\n[00:01.15][00:03.15]花开\n[00:04.100]')
  expect(cueAt(cues, 1.049)).toBeUndefined()
  expect(cueAt(cues, 1.05)?.active).toBe(0)
  expect(cueAt(cues, 3.05)?.line).toBe(1)
  expect(cueAt(cues, 4)?.words).toEqual([])
})
test.each([
  '',
  '[ti:歌词]',
  '[00:72.00]早',
  '[00:10.00]晚',
  '[00:00.00]早\n晚',
  '\0',
  '行'.repeat(65537),
])('坏歌词不保存，保留修改机会 %#', (input) => {
  expect(() => parseLines(input, song)).toThrow()
})
test('从指定小节预备、暂停、变速、停止，歌词始终读取同一音频时钟', () => {
  let frame: (() => void) | undefined
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
    frame = callback
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', () => {
    frame = undefined
  })
  const audio = { context: { currentTime: 0 }, play: () => () => {} }
  const clock = lyricClock()
  const listener = vi.fn()
  const unsubscribe = clock.subscribe(listener)
  const run = createPlayback(
    'perform',
    song.vocal.measures[1]![0]!.index,
    1,
    audio,
    () => {},
    song.vocal,
    undefined,
    clock.publish,
  )
  const tick = (time: number) => {
    audio.context.currentTime = time
    frame?.()
  }
  tick(1.5)
  expect(clock.read()).toBe(2)
  tick(2.58)
  expect(clock.read()).toBeCloseTo(2.55)
  run.pause()
  tick(5)
  expect(clock.read()).toBeCloseTo(2.55)
  run.setSpeed(0.5)
  run.resume()
  tick(6)
  expect(clock.read()).toBeCloseTo(3.05)
  unsubscribe()
  listener.mockClear()
  run.stop()
  tick(7)
  expect(listener).not.toHaveBeenCalled()
})

test('有词的谱子在缺词小节保留上句，补词后按原小节显示，尾奏不标缺词', () => {
  const piece = arrange({
    title: '早春',
    author: '自编',
    bpm: 120,
    phraseSizes: [3, 4, 0],
    sections: [
      {
        name: '练习',
        bars: ['C 12345-3-', 'G 12345671', 'C 1-------'],
        lyrics: ['花开了', '', ''],
      },
    ],
  })
  const text = embeddedText(piece)
  expect(text).toBe('花开了\n\n')
  expect(savedText(piece, text)).toBe('')
  const cues = lyricTimeline(piece, '')
  const gap = cueAt(cues, 2)!
  expect(lyricGap(cues, gap)).toEqual({ measure: 2, previous: '花开了' })
  expect(gap.active).toBe(-1)
  expect(cueAt(cues, 4)?.missing).toBe(false)
  expect(instrumentalLabel(cues, cueAt(cues, 4))).toBe('尾奏')
  const fixed = savedText(piece, '花开了\n风儿来了\n')
  expect(fixed.endsWith('\n')).toBe(true)
  expect(cueAt(lyricTimeline(piece, fixed), 2)?.words.join('')).toBe('风儿来了')
})
test('时间标记中的无词段按位置显示前奏、间奏和尾奏', () => {
  const cues = lyricTimeline(song, '[00:00]\n[00:01]甲\n[00:02]\n[00:03]乙\n[00:04]')
  expect([0, 2, 4].map((at) => instrumentalLabel(cues, cueAt(cues, at)))).toEqual([
    '前奏',
    '间奏',
    '尾奏',
  ])
})
