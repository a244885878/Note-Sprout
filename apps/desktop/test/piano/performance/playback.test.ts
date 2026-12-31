import { afterEach, expect, test, vi } from 'vitest'
import { eighth, notes, totalSlots, original } from '../../../src/piano/demo/demo'
import { applyRange, transpose } from '../../../src/piano/demo/fingering'
import { createPlayback, speeds, type Speed } from '../../../src/piano/session/playback'
import type { Session, TimedMode } from '../../../src/piano/session/session'
import { compileScore } from '../../../src/library/score/score'
import { performanceScore } from '../../../src/library/score/performanceScore'

afterEach(() => vi.unstubAllGlobals())

test('正式演奏在首拍和前后 50 毫秒边界按实际音频时钟匹配，超出 1 毫秒仍不命中', () => {
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const context = { currentTime: 0 }
  const score = performanceScore(
    compileScore(
      [
        [
          [60, null, null, null, 62, null, null, null],
          [70, 80],
        ],
      ],
      120,
      [
        [0, 300, 60, 81],
        [600, 780, 62, 55],
      ],
    ),
  )
  const live = createPlayback('perform', 0, 1, { context, play: vi.fn() }, vi.fn(), score)
  const hit = (time: number, midi: number) => {
    context.currentTime = time
    return live.performanceTarget(midi)?.velocity
  }
  expect(hit(2.029, 60)).toBeUndefined()
  expect(hit(2.03, 60)).toBe(81)
  expect(hit(2.38, 60)).toBe(81)
  expect(hit(2.381, 60)).toBeUndefined()
  expect(hit(2.579, 62)).toBeUndefined()
  expect(hit(2.58, 62)).toBe(55)
  live.stop()
})

test.each(speeds)('正式演奏 %s 倍速下，同键间几毫秒的休止不把第二击切回前一击的重音', (speed) => {
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const context = { currentTime: 0 }
  const play = vi.fn()
  const score = performanceScore(
    compileScore(
      [
        [
          [60, null, null, null, 62, null, null, null],
          [70, 80],
        ],
      ],
      120,
      [
        [0, 292, 60, 88],
        [300, 520, 60, 48],
        [700, 920, 60, 72],
        [930, 1220, 62, 63],
      ],
    ),
  )
  const live = createPlayback('perform', 0, speed, { context, play }, vi.fn(), score)
  const at = (ms: number, input: number | string = 60) => {
    context.currentTime = 0.03 + (2 + ms / 1000) / speed
    return live.performanceTarget(input)?.velocity
  }
  const key = score.notes[0]!.key.code
  expect(at(300 - 51 * speed)).toBe(88)
  expect(at(300 - 50 * speed)).toBe(48)
  expect(at(291)).toBe(48)
  expect(at(293)).toBe(48)
  expect(at(294, key)).toBe(48)
  expect(at(300)).toBe(48)
  expect(at(303)).toBe(48)
  expect(at(530)).toBe(48)
  expect(at(610)).toBeUndefined()
  expect(at(700 - 49 * speed)).toBe(72)
  expect(at(924)).toBe(72)
  expect(at(924, 62)).toBe(63)
  expect(play).not.toHaveBeenCalled()
  live.stop()
})

test('正式演奏跨区时按电脑键取实时谱位，触屏 MIDI、其它按键和预备拍不代弹', () => {
  const frame = vi.fn(() => 1)
  vi.stubGlobal('requestAnimationFrame', frame)
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const context = { currentTime: 0 }
  const play = vi.fn()
  const score = applyRange(
    performanceScore(
      compileScore(
        [
          [
            [74, null, 77, null, 60, null, 55, null],
            [84, 61, 79, 50],
          ],
        ],
        120,
        [
          [0, 300, 74, 84],
          [300, 500, 77, 61],
          [500, 850, 60, 79],
          [850, 1650, 55, 50],
        ],
      ),
    ),
    0,
  )
  expect(score.notes[0]?.octave).toBe(0)
  expect(score.notes[1]?.key.code).toBe('KeyR')
  const draw = vi.fn()
  const clock = vi.fn()
  const live = createPlayback('perform', 0, 1, { context, play }, draw, score, undefined, clock)
  expect(live.performanceTarget('KeyR')).toBeUndefined()
  context.currentTime = 2.22
  expect(live.performanceTarget('KeyR')).toBeUndefined()
  context.currentTime = 2.3
  expect(live.performanceTarget('KeyR')?.velocity).toBe(61)
  context.currentTime = 2.343
  expect(live.performanceTarget('KeyT')).toBeUndefined()
  expect(draw).toHaveBeenCalledTimes(1)
  expect(live.performanceTarget('KeyR')?.key.midi).toBe(77)
  expect(live.performanceTarget('KeyR')?.velocity).toBe(61)
  expect(draw).toHaveBeenCalledTimes(2)
  expect(draw).toHaveBeenLastCalledWith({ mode: 'perform', index: 1, countIn: 0 })
  expect(clock).toHaveBeenCalledTimes(1)
  expect(live.performanceTarget('KeyT')).toBeUndefined()
  expect(live.performanceTarget(65)).toBeUndefined()
  expect(live.performanceTarget(77)?.velocity).toBe(61)
  expect(frame).toHaveBeenCalledTimes(1)
  expect(play).not.toHaveBeenCalled()
  live.stop()
})

test('音区交叠时按画面上正确的琴键仍取当前音的力度，提示键优先且只读一次时钟', () => {
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn(() => 1),
  )
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const now = vi.fn(() => 0)
  const context = {
    get currentTime() {
      return now()
    },
  }
  const score = applyRange(
    performanceScore(
      compileScore(
        [
          [
            [77, null, 74, null, 62, null, 55, null],
            [84, 61, 79, 50],
          ],
        ],
        120,
        [
          [0, 300, 77, 84],
          [300, 400, 74, 61],
          [400, 850, 62, 79],
          [850, 1650, 55, 50],
        ],
      ),
    ),
    0,
  )
  const draw = vi.fn()
  const play = vi.fn()
  const live = createPlayback('perform', 0, 1, { context, play }, draw, score)
  expect(score.notes[1]?.key.code).toBe('KeyO')
  now.mockClear().mockReturnValue(2.343)
  expect(live.performanceTarget('KeyW', 74)?.velocity).toBe(61)
  expect(now).toHaveBeenCalledTimes(1)
  expect(draw).toHaveBeenLastCalledWith({ mode: 'perform', index: 1, countIn: 0 })
  expect(live.performanceTarget('KeyO', 86)?.key.midi).toBe(74)
  expect(live.performanceTarget('KeyW', 62)).toBeUndefined()
  expect(live.performanceTarget(62)).toBeUndefined()
  now.mockReturnValue(2.395)
  // 下一音也用 KeyW，画面延迟时优先保留当前正确的 74。
  expect(live.performanceTarget('KeyW', 74)?.key.midi).toBe(74)
  expect(live.performanceTarget('KeyW', 62)?.key.midi).toBe(62)
  now.mockReturnValue(2.451)
  expect(live.performanceTarget('KeyW', 74)?.key.midi).toBe(62)
  expect(play).not.toHaveBeenCalled()
  live.stop()
})

test('正式按键即时读取音频时钟，画面落后、暂停和变速不会把上一个字的表情给下一键', () => {
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn(() => 1),
  )
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const context = { currentTime: 0 }
  const score = performanceScore(
    compileScore(
      [
        [
          [60, null, null, null, 62, null, null, null],
          [70, 80],
        ],
      ],
      120,
      [
        [0, 300, 60, 83],
        [300, 500, 60, 46],
        [640, 920, 62, 72],
      ],
    ),
  )
  const draw = vi.fn()
  const play = vi.fn(() => vi.fn())
  const clock = vi.fn()
  const live = createPlayback('perform', 0, 1, { context, play }, draw, score, undefined, clock)
  context.currentTime = 2.02
  expect(live.performanceTarget(60)).toBeUndefined()
  context.currentTime = 2.16
  expect(live.performanceTarget(60)?.velocity).toBe(83)
  context.currentTime = 2.34
  expect(live.performanceTarget(60)?.velocity).toBe(46)
  expect(live.performanceTarget(62)).toBeUndefined()
  expect(draw).toHaveBeenCalledTimes(1)
  expect(clock).toHaveBeenCalledTimes(1)
  live.pause()
  context.currentTime = 5
  expect(live.performanceTarget(60)).toBeUndefined()
  live.setSpeed(0.5)
  live.resume()
  context.currentTime = 5.59
  expect(live.performanceTarget(62)).toBeUndefined()
  context.currentTime = 5.7
  expect(live.performanceTarget(62)?.velocity).toBe(72)
  expect(play).not.toHaveBeenCalled()
  live.stop()
  expect(live.performanceTarget(62)).toBeUndefined()
})

// 用可控音频时钟逐帧检查实际调度的起音和取消操作，不依赖机器帧率。
function setup(mode: TimedMode, from = 0, speed: Speed = 1) {
  const context = { currentTime: 0 }
  const frames = new Map<number, () => void>()
  let id = 0
  vi.stubGlobal('requestAnimationFrame', (draw: () => void) => {
    frames.set(++id, draw)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (frame: number) => frames.delete(frame))
  const play = vi.fn<
    (midi: number, start?: number, length?: number, velocity?: number) => () => void
  >(() => vi.fn<() => void>())
  const events: Session[] = []
  const player = createPlayback(mode, from, speed, { context, play }, (state) => events.push(state))
  function tick(seconds: number) {
    context.currentTime = 0.03 + seconds
    const pending = Array.from(frames.values())
    frames.clear()
    pending.forEach((draw) => draw())
    expect(frames.size).toBeLessThanOrEqual(1)
    return events.at(-1)
  }
  return { player, play, events, frames, tick }
}

test('示范中升八度并移调，立即撤销原音，暂停改调后按原速度从原位置续播', () => {
  const { player, play, tick, frames } = setup('demo', 0, 0.5)
  tick(2.5 * eighth)
  const previous = play.mock.results.slice()
  play.mockClear()
  player.retune(transpose(original, 1, 1))
  expect(previous.at(-1)!.value).toHaveBeenCalled()
  expect(play.mock.calls[0]![0]).toBe(notes[1]!.key.midi + 13)
  expect(play.mock.calls[0]![2]).toBeCloseTo(1.5 * eighth + 0.9)
  expect(frames.size).toBe(1)
  player.pause()
  play.mockClear()
  player.retune(transpose(original, 0, -1))
  expect(play).not.toHaveBeenCalled()
  player.resume()
  expect(play.mock.calls[0]![0]).toBe(notes[1]!.key.midi - 1)
  expect(play.mock.calls[0]![2]).toBeCloseTo(1.5 * eighth + 0.9)
  player.stop()
})

test.each(speeds)('示范 %s 倍速按原音高排音，跨页后准时回到完成状态', (speed) => {
  const { play, tick, frames } = setup('demo', 0, speed)
  const duration = eighth / speed
  for (let i = 0; i < totalSlots; i++) {
    // 即使半速，两次刷新间隔也应短于预排窗口。
    if (i > 0) tick((i - 0.5) * duration)
    const state = tick((i + 0.01) * duration)
    if (i === 32) expect(state).toMatchObject({ index: 23 })
    expect(state?.mode).toBe('demo')
  }
  expect(tick(totalSlots * duration + 0.001)).toEqual({ mode: 'complete', finished: 'demo' })
  expect(play.mock.calls.map(([midi]) => midi)).toEqual(notes.map((note) => note.key.midi))
  for (const [i, note] of notes.entries()) {
    expect(play.mock.calls[i]![1]).toBeCloseTo(0.03 + note.start * duration)
  }
  expect(frames.size).toBe(0)
})

test('暂停可撤销预排音，暂停期间变速保留剩余的半拍，停止后不能继续', () => {
  const { player, play, tick, events, frames } = setup('demo')
  tick(0.5 * eighth)
  player.pause()
  player.pause()
  expect(frames.size).toBe(0)
  expect(play.mock.calls.map(([midi]) => midi)).toEqual([60, 64, 67])
  for (const result of play.mock.results) expect(result.value).toHaveBeenCalledOnce()
  player.setSpeed(0.5)
  expect(tick(20)).toMatchObject({ mode: 'demo', index: 0, paused: true })
  expect(play).toHaveBeenCalledTimes(3)
  player.resume()
  player.resume()
  expect(play.mock.calls[3]?.[2]).toBeCloseTo(eighth + 0.9)
  expect(tick(20 + eighth - 0.005)).toMatchObject({ index: 0 })
  expect(tick(20 + eighth + 0.005)).toMatchObject({ index: 1 })
  const n = events.length
  player.stop()
  player.resume()
  player.setSpeed(1.25)
  tick(100)
  expect(events).toHaveLength(n)
  expect(frames.size).toBe(0)
})

test('播放中变速不重弹当前音，旧速度排好的下一个音只保留一次', () => {
  const { player, play, tick } = setup('demo')
  tick(eighth / 2)
  player.setSpeed(0.5)
  expect(play.mock.results[0]?.value).not.toHaveBeenCalled()
  expect(play.mock.results[1]?.value).toHaveBeenCalledOnce()
  expect(play.mock.results[2]?.value).toHaveBeenCalledOnce()
  expect(play.mock.calls.map((call) => call[0])).toEqual([60, 64, 67, 64])
  expect(play.mock.calls[3]![1]).toBeCloseTo(0.03 + 1.5 * eighth)
  expect(tick(eighth * 1.49)).toMatchObject({ index: 0 })
  expect(tick(eighth * 1.51)).toMatchObject({ index: 1 })
  player.stop()
})

test('从中间正式演奏，预备拍和演奏中暂停都不丢位置，始终不代弹', () => {
  const { player, tick, play } = setup('perform', 23, 0.5)
  expect(tick(5 * eighth)).toMatchObject({ index: 23, countIn: 3 })
  player.pause()
  player.setSpeed(1)
  expect(tick(12)).toMatchObject({ paused: true, countIn: 3 })
  player.resume()
  expect(tick(12 + 1.51 * eighth)).toMatchObject({ index: 23, countIn: 2 })
  expect(tick(12 + 5.51 * eighth)).toMatchObject({ index: 23, countIn: 0 })
  player.pause()
  tick(60)
  player.resume()
  expect(tick(60 + 1.1 * eighth)).toMatchObject({ index: 24, countIn: 0 })
  expect(tick(90)).toEqual({ mode: 'complete', finished: 'perform' })
  expect(play).not.toHaveBeenCalled()
})

test('最后一个长音中途暂停，继续后只走剩余的时值', () => {
  const { player, tick } = setup('demo', notes.length - 1)
  tick(3.5 * eighth)
  player.pause()
  tick(60)
  player.resume()
  expect(tick(60 + 0.49 * eighth)?.mode).toBe('demo')
  expect(tick(60 + 0.51 * eighth)?.mode).toBe('complete')
})
