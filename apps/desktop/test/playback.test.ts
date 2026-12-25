import { afterEach, expect, test, vi } from 'vitest'
import { eighth, notes, totalSlots, original } from '../src/piano/demo'
import { transpose } from '../src/piano/fingering'
import { createPlayback, speeds, type Speed } from '../src/piano/playback'
import type { Session, TimedMode } from '../src/piano/session'

afterEach(() => vi.unstubAllGlobals())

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
