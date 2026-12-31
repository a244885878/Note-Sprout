import { expect, it } from 'vitest'
import { checkRecording } from '../../../../../electron/renderer/transcription/engine/input'
import { pair } from '../fixture'

it('用同一解码时钟的整帧长度，包括尾端不满一毫秒时的最后一帧', () => {
  for (const ms of [451, 799, 1599, 9990]) {
    const s = pair(ms)
    expect(checkRecording(s)).toBe(Math.ceil((s.vocal.frames.pcm.length * 1000) / 22050))
  }
})

it('允许两路测到相同信号，不允许把同一个缓冲区或同源标签当两路', () => {
  const x = pair(800)
  expect(checkRecording(x)).toBe(800)
  for (const stream of [
    { ...x.mix, kind: 'vocal' },
    { ...x.mix, origin: 320 },
    { ...x.mix, rate: 44100 },
    { ...x.mix, frames: pair(801).mix.frames },
    { ...x.mix, frames: { ...x.mix.frames, world: x.vocal.frames.world.subarray() } },
    { ...x.mix, frames: x.vocal.frames },
  ])
    expect(() => checkRecording({ ...x, mix: stream as typeof x.mix })).toThrow()
})

it('残缺帧、非数值及越界输出不可作为静音处理', () => {
  for (const key of [
    'world',
    'swift',
    'syllables',
    'polyphony',
    'articulation',
    'changes',
    'pcm',
  ] as const) {
    const s = pair(1000)
    const f = s.vocal.frames
    const v = f[key]
    const bad = { ...f, [key]: v.subarray(0, v.length - 1) }
    expect(() => checkRecording({ ...s, vocal: { ...s.vocal, frames: bad } })).toThrow()
  }
  for (const [k, i, value] of [
    ['world', 3, 12400],
    ['swift', 3, NaN],
    ['swift', 2, Infinity],
    ['swift', 7, -0.01],
    ['syllables', 6, 1.3],
    ['articulation', 8, 3],
    ['changes', 6, 2],
  ] as const) {
    const s = pair(550)
    s.mix.frames[k][i] = value
    expect(() => checkRecording(s)).toThrow()
  }
})
it('短到无法形成一次触发或已经取消的录音不分析', () => {
  expect(() => checkRecording(pair(24))).toThrow()
  const signal = AbortSignal.abort(new Error('停止'))
  expect(() => checkRecording(pair(500), signal)).toThrow('停止')
})
