import { afterEach, expect, test, vi } from 'vitest'
import { arrange } from '../../src/library/score/arrangement'
import { performanceScore } from '../../src/library/score/performanceScore'
import { arrangeBand } from '../../src/band/playback/parts'
import { recordedBand } from '../../src/band/recording/recorded'
import { createBand, createPracticeBand, type PlayBand } from '../../src/band/playback/transport'
import { createPlayback } from '../../src/piano/session/playback'
import { transpose } from '../../src/piano/demo/fingering'

const song = arrange({
  title: '测试',
  author: '示例',
  bpm: 100,
  sections: [
    { name: '主歌', bars: ['C 1-3-5-3-', 'F/G 4-6-572-'] },
    { name: '副歌', chorus: true, bars: ['G 54321234', 'C 1-------'] },
  ],
})
const track = arrangeBand(song.harmony, 'solo')
afterEach(() => vi.unstubAllGlobals())

test('跟练在定位中松键等定位结束再停，下一键和新示范不受旧暂停影响', () => {
  const audio = Object.assign(new EventTarget(), {
    paused: true,
    seeking: false,
    currentTime: 0,
    duration: 10,
    playbackRate: 1,
    pause: vi.fn(() => {
      audio.paused = true
    }),
    play: vi.fn(async () => {
      audio.paused = false
    }),
  })
  const player = audio as unknown as HTMLAudioElement
  const band = recordedBand(player, 0.25)
  function seeked() {
    audio.seeking = false
    audio.dispatchEvent(new Event('seeked'))
  }
  band.schedule(0, 2, 0.25, 3)
  audio.seeking = true
  band.cancel()
  band.cancel()
  expect(audio.pause).not.toHaveBeenCalled()
  seeked()
  expect(audio.pause).toHaveBeenCalledOnce()
  audio.paused = false
  audio.seeking = true
  band.schedule(1, 4, 0.25, 5)
  band.cancel()
  band.schedule(1, 5, 0.25, 6)
  seeked()
  expect(audio.pause).toHaveBeenCalledOnce()
  expect(audio.currentTime).toBe(1.25)
  audio.seeking = true
  band.cancel()
  const demo = recordedBand(player, 0.25)
  demo.schedule(2, 8, 0.25)
  seeked()
  expect(audio.pause).toHaveBeenCalledOnce()
  expect(audio.currentTime).toBe(2)
  audio.seeking = true
  demo.cancel()
  expect(audio.pause).toHaveBeenCalledOnce()
  seeked()
  expect(audio.pause).toHaveBeenCalledTimes(2)
})

test('正式演奏中途校准进度时退出，跳转完成再停，重开时撤销旧暂停', () => {
  const audio = Object.assign(new EventTarget(), {
    paused: false,
    seeking: false,
    currentTime: 1,
    duration: 10,
    playbackRate: 1,
    pause: vi.fn(() => {
      audio.paused = true
    }),
  })
  const player = audio as unknown as HTMLAudioElement
  const band = recordedBand(player, 0.25)
  band.schedule(1, 4, 0.25)
  band.schedule(1.2, 4.8, 0.25)
  expect(audio.currentTime).toBeCloseTo(1.2)
  audio.seeking = true
  band.cancel()
  audio.dispatchEvent(new Event('seeked'))
  expect(audio.pause).not.toHaveBeenCalled()
  const replay = recordedBand(player, 0.25)
  replay.reset()
  replay.schedule(2, 0, 0.25)
  audio.seeking = false
  audio.dispatchEvent(new Event('seeked'))
  expect(audio.currentTime).toBe(0)
  expect(audio.pause).not.toHaveBeenCalled()
  audio.seeking = true
  replay.cancel()
  expect(audio.pause).not.toHaveBeenCalled()
  audio.seeking = false
  audio.dispatchEvent(new Event('seeked'))
  expect(audio.pause).toHaveBeenCalledOnce()
})

test('示范刚开始就停止，播放已就绪但定位未完成时只在定位完成后暂停一次', async () => {
  const audio = Object.assign(new EventTarget(), {
    paused: true,
    seeking: false,
    currentTime: 0,
    duration: 10,
    playbackRate: 1,
    pause: vi.fn(),
    play: async () => {
      audio.paused = false
      audio.seeking = true
    },
  })
  const band = recordedBand(audio as unknown as HTMLAudioElement, 0.25)
  band.schedule(0, 4, 0.25)
  await Promise.resolve()
  band.schedule(0.02, 4.08, 0.25)
  band.cancel()
  band.cancel()
  expect(audio.pause).not.toHaveBeenCalled()
  audio.seeking = false
  audio.dispatchEvent(new Event('seeked'))
  audio.dispatchEvent(new Event('seeked'))
  expect(audio.pause).toHaveBeenCalledOnce()
})

test('跟练接指不断开录音，短音将结束时不追赶刚完成的定位，抬手和跨句仍暂停', async () => {
  const { audio, band } = recording(0.25)
  let draw = () => {}
  vi.stubGlobal('requestAnimationFrame', (next: () => void) => {
    draw = next
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const clock = { currentTime: 0 }
  const practice = createPracticeBand(band, clock, 0.25, 1)
  practice.follow(4, 0.48)
  await Promise.resolve()
  expect(audio.currentTime).toBe(1)
  audio.pause.mockClear()
  clock.currentTime = 0.09
  draw()
  expect(audio.currentTime).toBe(1)
  audio.currentTime = 1.06
  clock.currentTime = 0.1
  practice.follow(4.48, 0.6, true)
  expect(audio.pause).not.toHaveBeenCalled()
  expect(audio.play).toHaveBeenCalledOnce()
  expect(audio.currentTime).toBe(1.06)
  practice.release()
  expect(audio.paused).toBe(true)
  practice.follow(8, 1)
  expect(audio.currentTime).toBe(2)
  clock.currentTime = 0.36
  draw()
  expect(audio.paused).toBe(true)
})

function setup() {
  const play = vi.fn<PlayBand>(() => vi.fn())
  const band = createBand(track, play, true)
  const clock = { currentTime: 0 }
  let callback: (() => void) | undefined
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
    callback = cb
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', () => {
    callback = undefined
  })
  function tick(now: number) {
    clock.currentTime = now
    const draw = callback
    callback = undefined
    draw?.()
  }
  return { play, band, clock, tick }
}

function recording(eighth = song.solo.eighth) {
  const audio = {
    paused: true,
    seeking: false,
    currentTime: 0,
    duration: 10,
    playbackRate: 1,
    pause: vi.fn(() => {
      audio.paused = true
    }),
    play: vi.fn(async () => {
      audio.paused = false
    }),
  }
  return { audio, band: recordedBand(audio as unknown as HTMLAudioElement, eighth) }
}

test('录音示范连续变速保持同一次播放，主动暂停才重新定位，续播不跳过当前音', async () => {
  const { clock, tick } = setup()
  const { audio, band } = recording()
  const play = vi.fn<(key: number, at: number) => () => void>(() => vi.fn())
  const run = createPlayback('demo', 0, 1.25, { context: clock, play }, vi.fn(), song.solo, band)
  expect(audio.play).toHaveBeenCalledOnce()
  expect(audio.currentTime).toBe(0)
  expect(audio.playbackRate).toBe(1.25)
  await new Promise<void>((resolve) => queueMicrotask(resolve))
  audio.pause.mockClear()
  const onset = play.mock.calls[0]![1]
  expect(onset).toBeGreaterThan(0.03)
  audio.currentTime = 0.24
  tick(onset + 0.2)
  run.setSpeed(0.5)
  expect(audio.playbackRate).toBe(0.5)
  audio.currentTime = 0.29
  tick(onset + 0.3)
  run.setSpeed(0.75)
  expect(audio.playbackRate).toBe(0.75)
  expect(audio.currentTime).toBe(0.29)
  expect(audio.pause).not.toHaveBeenCalled()
  expect(audio.play).toHaveBeenCalledOnce()
  run.pause()
  run.setSpeed(1)
  tick(4)
  expect(audio.paused).toBe(true)
  run.resume()
  expect(audio.play).toHaveBeenCalledTimes(2)
  expect(audio.currentTime).toBeCloseTo(0.3)
  expect(audio.playbackRate).toBe(1)
  run.stop()
  expect(audio.paused).toBe(true)
})

test('跟练变速保持当前录音直到音尾，正式演奏变速仍等待预备拍', async () => {
  const { clock, tick } = setup()
  const { audio, band } = recording()
  const practice = createPracticeBand(band, clock, 0.3, 1)
  practice.follow(2, 2)
  await new Promise<void>((resolve) => queueMicrotask(resolve))
  audio.pause.mockClear()
  audio.currentTime = 0.8
  tick(0.2)
  practice.setSpeed(0.5)
  expect(audio.playbackRate).toBe(0.5)
  expect(audio.pause).not.toHaveBeenCalled()
  audio.currentTime = 1.19
  tick(0.99)
  expect(audio.play).toHaveBeenCalledOnce()
  expect(audio.paused).toBe(false)
  tick(1.01)
  expect(audio.paused).toBe(true)
  practice.stop()
  const run = createPlayback(
    'perform',
    0,
    1,
    { context: clock, play: vi.fn() },
    vi.fn(),
    song.solo,
    band,
  )
  tick(1.44)
  run.setSpeed(1.25)
  tick(3.03)
  expect(audio.paused).toBe(true)
  tick(3.05)
  expect(audio.paused).toBe(false)
  expect(audio.playbackRate).toBe(1.25)
  expect(audio.currentTime).toBeCloseTo(0.0125)
  run.stop()
})

test('快放按实际时差校准，单帧抖动不跳转，持续偏移和大幅跑拍仍能对齐', () => {
  const { audio, band } = recording()
  const frame = (now: number, delay: number) => {
    audio.currentTime = (now - delay) * 1.25
    band.schedule(now, (now * 1.25) / 0.3, 0.3 / 1.25)
    return now - audio.currentTime / 1.25
  }
  audio.paused = false
  for (let i = 0; i < 30; i++) expect(frame(1 + i / 60, 0.073)).toBeCloseTo(0.073, 4)
  expect(frame(1.6, 0.09)).toBeCloseTo(0.09)
  expect(frame(1.62, 0.04)).toBeCloseTo(0.04)
  expect(frame(1.8, 0.09)).toBeCloseTo(0.09)
  expect(frame(1.87, 0.09)).toBeCloseTo(0)
  expect(frame(2, -0.2)).toBeCloseTo(0)
})

test('鼓、贝斯、和声同拍进入，副歌有加花，弹唱保留节奏组并给分解和弦留空间', () => {
  const vocal = arrangeBand(song.harmony, 'vocal')
  expect(track).toHaveLength(song.solo.totalSlots)
  expect(track[0]?.map((hit) => hit.part)).toEqual([
    'kick',
    'hat',
    'bass',
    'chord',
    'chord',
    'chord',
  ])
  expect(track[2]?.some((hit) => hit.part === 'snare')).toBe(true)
  expect(track[21]?.some((hit) => hit.part === 'kick')).toBe(true)
  expect(vocal[2]?.some((hit) => hit.part === 'chord')).toBe(false)
  expect(vocal.flat().filter((hit) => hit.part !== 'chord')).toEqual(
    track.flat().filter((hit) => hit.part !== 'chord'),
  )
})
test('跟练只排当前音，提前松开撤销后续拍子，长按到时停住，重开伴奏不回放前一音', () => {
  const { band, clock, play, tick } = setup()
  const practice = createPracticeBand(band, clock, 0.3, 1)
  expect(play).not.toHaveBeenCalled()
  practice.follow(0, 2)
  tick(0.15)
  expect(play).toHaveBeenCalledTimes(7)
  practice.release()
  expect(play.mock.results[6]!.value).toHaveBeenCalledOnce()
  tick(10)
  expect(play).toHaveBeenCalledTimes(7)
  practice.follow(2, 2)
  tick(10.12)
  const count = play.mock.calls.length
  tick(19)
  expect(play).toHaveBeenCalledTimes(count)
  practice.switchBand(false)
  practice.follow(4, 4)
  tick(19.15)
  expect(play).toHaveBeenCalledTimes(count)
  practice.switchBand(true)
  tick(19.2)
  expect(play.mock.calls[count]?.[1]).toBeCloseTo(19.3)
  practice.setSpeed(0.5)
  tick(19.21)
  expect(play.mock.calls.at(-1)?.[1]).toBeCloseTo(19.4)
  practice.stop()
  expect(play.mock.results.at(-1)?.value).toHaveBeenCalledOnce()
})
test('正式演奏从中间开始，预备四拍不提前发声，静音、暂停、变速不代弹', () => {
  const { band, clock, play, tick } = setup()
  const main = vi.fn(() => vi.fn())
  const states = vi.fn()
  const from = song.solo.measures[1]![0]!.index
  const run = createPlayback(
    'perform',
    from,
    1,
    { context: clock, play: main },
    states,
    song.solo,
    band,
  )
  tick(2)
  expect(play).not.toHaveBeenCalled()
  tick(2.32)
  expect(play.mock.calls[0]?.[1]).toBeCloseTo(2.43)
  expect(play.mock.calls.find(([hit]) => hit.part === 'bass')?.[0].midi).toBe(41)
  tick(2.45)
  run.switchBand(false)
  expect(play.mock.results[0]!.value).toHaveBeenCalledOnce()
  const count = play.mock.calls.length
  tick(3.1)
  expect(play).toHaveBeenCalledTimes(count)
  expect(states).toHaveBeenLastCalledWith({ mode: 'perform', index: from + 1, countIn: 0 })
  run.pause()
  run.switchBand(true)
  run.setSpeed(0.5)
  tick(12)
  expect(play).toHaveBeenCalledTimes(count)
  run.resume()
  tick(12.4)
  expect(play.mock.calls.at(-1)?.[1]).toBeCloseTo(12.46)
  run.stop()
  expect(play.mock.results.at(-1)?.value).toHaveBeenCalledOnce()
  expect(main).not.toHaveBeenCalled()
})
test('移调后示范主音、贝斯与和声一起变化，鼓组与原谱不变', () => {
  const { band, clock, play } = setup()
  const main = vi.fn(() => vi.fn())
  const run = createPlayback(
    'demo',
    0,
    1,
    { context: clock, play: main },
    vi.fn(),
    transpose(song.solo, 0, 2),
    band,
  )
  expect(main.mock.calls[0]).toEqual([62, 0.03, 1.5, 78, 0.6])
  const first = track[0]!
  expect(play.mock.calls.map(([hit]) => hit)).toEqual(
    first.map((hit) =>
      hit.part === 'bass' || hit.part === 'chord' ? { ...hit, midi: hit.midi + 2 } : hit,
    ),
  )
  play.mockClear()
  run.retune(song.solo)
  expect(play.mock.calls.map(([hit]) => hit)).toEqual(first)
  run.stop()
})

test('录音处理器初次加载期间，主旋律和歌词等待伴奏，首拍完整播放', () => {
  const { clock, tick } = setup()
  const { audio, band } = recording()
  const play = vi.fn(() => vi.fn())
  const time = vi.fn()
  let waiting = true
  const run = createPlayback(
    'demo',
    0,
    1,
    { context: clock, play },
    vi.fn(),
    transpose(song.solo, 1),
    {
      ...band,
      preparing: () => waiting,
      startDelay: () => 0.08,
    },
    time,
  )
  tick(0.45)
  expect(play).not.toHaveBeenCalled()
  expect(audio.play).not.toHaveBeenCalled()
  expect(time).toHaveBeenLastCalledWith(0)
  waiting = false
  tick(0.6)
  expect(play).toHaveBeenCalledWith(72, expect.closeTo(0.68), 1.5, 78, 0.6)
  expect(audio.currentTime).toBe(0)
  expect(audio.play).toHaveBeenCalledOnce()
  run.stop()
})

test('示范按原谱和鼓点同步变速，暂停时所有已排声部同时停下', () => {
  const { band, clock, play, tick } = setup()
  const main = vi.fn(() => vi.fn())
  const run = createPlayback(
    'demo',
    0,
    1,
    { context: clock, play: main },
    () => {},
    song.solo,
    band,
  )
  expect(play.mock.calls[0]?.[1]).toBeCloseTo(0.03)
  expect(main).toHaveBeenCalledWith(60, 0.03, 1.5, 78, 0.6)
  tick(0.15)
  run.setSpeed(0.5)
  expect(play.mock.results.at(-1)?.value).toHaveBeenCalledOnce()
  tick(0.38)
  expect(play.mock.calls.at(-1)?.[1]).toBeCloseTo(0.51)
  run.pause()
  expect(main.mock.results[0]?.value).toHaveBeenCalledOnce()
  expect(play.mock.results.at(-1)?.value).toHaveBeenCalledOnce()
})

test('逐音选点偏离网格时主音立即起奏，合成乐队只从下一个八分格跟进', () => {
  const { band, clock, play, tick } = setup()
  const main = vi.fn(() => vi.fn())
  const score = performanceScore({
    ...song.solo,
    demo: [{ start: 2.412, seconds: 0.36, midi: 65, velocity: 80 }],
  })
  const from = score.notes.findIndex((n) => !n.rest)
  expect(score.notes[from]!.start).toBeCloseTo(8.04)
  const run = createPlayback('demo', from, 1, { context: clock, play: main }, vi.fn(), score, band)
  expect(main.mock.calls).toHaveLength(1)
  expect(play).not.toHaveBeenCalled()
  tick(0.11)
  expect(play).toHaveBeenCalledExactlyOnceWith(track[9]![0], expect.closeTo(0.318), 0.3)
  run.pause()
  run.resume()
  expect(play.mock.calls.at(-1)?.[1]).toBeCloseTo(0.318)
  run.stop()
})

test('弹唱练习不播放乐队，按住时歌词时钟从所选音开始并在音尾停止', () => {
  const { clock, tick, play } = setup()
  const publish = vi.fn()
  const practice = createPracticeBand(undefined, clock, 0.25, 1, publish)
  practice.follow(12, 2)
  expect(publish).toHaveBeenLastCalledWith(3)
  tick(0.2)
  expect(publish).toHaveBeenLastCalledWith(3.2)
  tick(0.7)
  expect(publish).toHaveBeenLastCalledWith(expect.closeTo(3.5, 3))
  practice.release()
  tick(1)
  expect(publish).toHaveBeenCalledTimes(3)
  expect(play).not.toHaveBeenCalled()
})
