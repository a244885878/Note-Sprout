import { describe, expect, it } from 'vitest'
import { isPreview, sampleLimit, validRecording } from '../electron/host/previewRequest'
import { group, identify, keyName, layered, defaultKey } from '../electron/renderer/samples/bank'
import { pick, liveSamples } from '../electron/host/samples'
import { bounded, prepare } from '../electron/renderer/samples/prepare'
import { velocityKeys } from '../electron/renderer/compare/render'

const sample = (layer: number, key = 60) => ({
  layer,
  key,
  channels: 1,
  pcm: new Uint8Array(12000),
})

describe('本机多力度钢琴采样', () => {
  it('识别音名、升号、八度和档位，拦截越界与重复', () => {
    for (let key = 21; key <= 108; key++)
      expect(identify(keyName(key) + 'v16.FLAC')).toEqual({ key, layer: 16 })
    expect(identify('f#4v2.WAV')).toEqual({ key: 66, layer: 2 })
    for (const file of [
      'C4.flac',
      'C4v0.wav',
      'C4v17.flac',
      'C0v2.wav',
      'C#8v1.wav',
      '../C4v3.wav',
      'C4v4.mp3',
      'B#4v1.wav',
    ])
      expect(() => identify(file)).toThrow()
    expect(() => group([sample(2), sample(2)])).toThrow(/重复/)
    expect(() => group([sample(2), sample(5, 62)])).toThrow(/同一个/)
  })
  it('按实际档数映射力度，选择最近音高，覆盖不足回退内置琴', () => {
    const bank = group([sample(11), sample(5), sample(8), sample(3, 64), sample(11, 64)])
    expect(defaultKey(bank)).toBe(60)
    expect([1, 50, 127].map((v) => pick(bank, 60, v)?.layer)).toEqual([5, 8, 11])
    expect(pick(bank, 62, 127)?.key).toBe(60)
    expect(pick(bank, 63, 127)?.key).toBe(64)
    expect(pick(bank, 57, 70)).toBeUndefined()
    for (const size of [2, 3, 4, 8, 16]) {
      const all = group(Array.from({ length: size }, (_, i) => sample(i + 1)))
      const hits = Array.from({ length: 128 }, (_, v) => pick(all, 60, v)!.layer)
      expect(new Set(hits).size).toBe(size)
      expect(hits).toEqual([...hits].sort((a, b) => a - b))
    }
  })
  it('单档和多档共享逐音时间与力度，去重传输，保留音域外的钢琴', () => {
    const bank = group([sample(5), sample(11)])
    const { frames, touches, events } = velocityKeys(60)
    events[0]!.midi = 36
    const original = structuredClone(events)
    const fixed = layered(bank, events, touches, true)
    const varied = layered(bank, events, touches)
    expect(isPreview({ frames, ...fixed })).toBe(true)
    expect(isPreview({ frames, ...varied })).toBe(true)
    expect(fixed.recordings).toHaveLength(1)
    expect(varied.recordings).toHaveLength(2)
    expect(varied.covered).toBe(5)
    expect(varied.notes[0]?.recording).toBeUndefined()
    expect(events).toEqual(original)
    expect(varied.notes).toMatchObject(original)
    expect(() => layered(bank, velocityKeys(35).events, touches)).toThrow(/音域/)
  })
  it('识别 FLAC 时长和声道，拒绝截断、过长或未知容器', () => {
    const raw = new ArrayBuffer(42),
      view = new DataView(raw)
    expect(bounded(raw)).toBe(false)
    view.setUint32(0, 0x664c6143)
    view.setUint32(4, 34)
    view.setUint32(18, (48000 << 12) + (1 << 9))
    view.setUint32(22, 48000)
    expect(bounded(raw)).toBe(true)
    expect(bounded(raw.slice(0, 41))).toBe(false)
    view.setUint32(22, 48000 * 61)
    expect(bounded(raw)).toBe(false)
    view.setUint32(22, 48000)
    view.setUint32(18, (48000 << 12) + (2 << 9))
    expect(bounded(raw)).toBe(false)
  })
  it('剪掉前导静音、保留左右声道，限制长度、峰值并淡出', () => {
    const source = new Float32Array(24000 * 7)
    expect(prepare([source])).toBeUndefined()
    source.fill(0.2, 1000)
    const pcm = prepare([source, source.map((n) => -n / 2)])!
    expect(pcm.length).toBe(sampleLimit * 4)
    const data = new Int16Array(pcm.buffer)
    expect(data[59]).toBe(0)
    expect(data[60]).toBeGreaterThan(0)
    expect(Math.abs(data[60]! + 2 * data[sampleLimit + 60]!)).toBeLessThanOrEqual(1)
    expect(data[sampleLimit - 1]).toBe(0)
    expect(data.at(-1)).toBe(0)
    source[123] = NaN
    expect(prepare([source])).toBeUndefined()
  })
  it('离线进程只接收本段使用、精确对齐且范围受限的单音', () => {
    const { frames, events } = velocityKeys(60)
    const job = {
      frames,
      notes: events.map((n) => ({ ...n, recording: 0 })),
      recordings: [sample(1)],
    }
    expect(isPreview(job)).toBe(true)
    expect(isPreview({ ...job, recordings: [sample(2, 66)] })).toBe(false)
    expect(isPreview({ ...job, recordings: [sample(1), sample(2)] })).toBe(false)
    expect(isPreview({ ...job, recordings: [] })).toBe(false)
    for (const pcm of [
      new Uint8Array(11),
      new Uint8Array(6001),
      new Uint8Array(6000).subarray(2),
      new Uint8Array(2 * sampleLimit + 2),
    ]) {
      expect(validRecording({ ...sample(1), pcm })).toBe(false)
    }
  })
})

it('实时试听整批生效，坏批次和过期请求不能覆盖正在使用的钢琴', () => {
  let counter = 10,
    swaps = 0
  const live = liveSamples(
    { stage: () => ++counter, swap: () => ++swaps, discard: () => {} },
    () => true,
  )
  const begin = (token: number) => live.update({ type: 'begin', token })
  const add = (token: number, layer: number) =>
    live.update({ type: 'sample', token, value: sample(layer) })
  const apply = (token: number) => live.update({ type: 'apply', token })
  expect(begin(1)).toBe(true)
  expect(add(1, 16)).toBe(true)
  expect(add(1, 1)).toBe(true)
  expect(live.lookup(60, 64, 0)).toBeUndefined()
  expect(apply(1)).toBe(true)
  expect(live.lookup(60, 1, 0)).toBe(12)
  expect(live.lookup(60, 100, 0)).toBe(11)
  expect(live.lookup(60, 100, 1)).toBeUndefined()
  expect(live.lookup(57, 60, 0)).toBeUndefined()
  expect(begin(2)).toBe(true)
  expect(add(2, 1)).toBe(true)
  expect(add(2, 1)).toBe(false)
  expect(apply(2)).toBe(false)
  expect(begin(3)).toBe(true)
  expect(begin(4)).toBe(true)
  expect(add(3, 1)).toBe(false)
  expect(add(4, 17)).toBe(false)
  expect(add(4, 2)).toBe(false)
  expect(live.lookup(61, 100, 0)).toBe(11)
  expect(swaps).toBe(1)
  expect(live.select('original')).toBe(true)
  expect(live.lookup(61, 100, 0)).toBeUndefined()
  expect(swaps).toBe(2)
})
