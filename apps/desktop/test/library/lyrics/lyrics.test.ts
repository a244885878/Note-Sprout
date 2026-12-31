import { afterEach, expect, test, vi } from 'vitest'
import { arrange } from '../../../src/library/score/arrangement'
import { embeddedText, savedText } from '../../../src/lyrics/source/source'
import {
  cueAt,
  instrumentalLabel,
  lyricGap,
  lyricClock,
  lyricPosition,
  lyricTimeline,
  parseLines,
} from '../../../src/lyrics/timing/timeline'
import { createPlayback } from '../../../src/piano/session/playback'
import { playNote } from '../../../src/piano/session/session'

const song = arrange({
  title: '音阶',
  author: '自编',
  bpm: 120,
  phraseSizes: [3, 4, 0],
  sections: [{ name: '练习', bars: ['C 12345-3-', 'F/G 4-65432-', 'C 1-------'] }],
})
afterEach(() => vi.unstubAllGlobals())

test('示范从选中小节起奏，变速、暂停续播和暂停中换谱都依照原速时间切字', () => {
  let frame: (() => void) | undefined
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => {
    frame = run
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', () => {
    frame = undefined
  })
  const audio = { context: { currentTime: 0 }, play: () => () => {} }
  const clock = lyricClock()
  const cues = lyricTimeline(song, '[00:02]<00:02>春<00:02.50>风')
  const tick = (time: number) => {
    audio.context.currentTime = time
    frame?.()
    return cueAt(cues, clock.read())?.active
  }
  const from = song.solo.measures[1]![0]!.index
  const demo = createPlayback('demo', from, 1, audio, vi.fn(), song.solo, undefined, clock.publish)
  expect(tick(0.28)).toBe(0)
  demo.setSpeed(1.25)
  expect(tick(0.47)).toBe(0)
  demo.pause()
  expect(tick(4)).toBe(0)
  demo.resume()
  expect(tick(4.02)).toBe(1)
  demo.stop()
  const restart = createPlayback(
    'demo',
    0,
    1,
    audio,
    vi.fn(),
    song.vocal,
    undefined,
    clock.publish,
    true,
  )
  expect(tick(7)).toBeUndefined()
  expect(clock.read()).toBe(0)
  restart.stop()
})

test('跟练按住时跟唱，提前松键后停在下一音，切回开头不沿用旧时钟', () => {
  const score = song.vocal
  const first = score.notes[0]!
  const held = playNote({ mode: 'practice', index: 0 }, 'A', first.key.midi, score)
  expect(lyricPosition(held, 0, 0.13)).toBe(0.13)
  const next = playNote(held, 'A', undefined, score)
  if (next.mode !== 'practice') throw new Error('应继续跟练')
  const target = score.notes[next.index]!.start * score.eighth
  expect(lyricPosition(next, target, 0.13)).toBe(target)
  expect(lyricPosition({ mode: 'idle' }, 0, 3.2)).toBe(0)
})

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
