import { readFileSync } from 'node:fs'
import { afterEach, expect, test, vi } from 'vitest'
import { analyze, type EnhancementTask } from '../src/importer/enhanceCore'
import { runEnhancement } from '../src/importer/runEnhancement'

const rate = 22050
const engine = new WebAssembly.Module(
  new Uint8Array(readFileSync(new URL('../src/assets/Enhance.wasm', import.meta.url))),
)

// 与 native/test/task_test.py 交给桌面版的四个合成事件一致。可平移到第六分钟末尾。
function task(offset = 0): Extract<EnhancementTask, { levels: number[] }> {
  const pcm = new ArrayBuffer(((offset + 1000) * rate * 2) / 1000)
  const tail = new DataView(pcm, pcm.byteLength - 2 * rate)
  for (let i = 0; i < rate; i++) {
    const t = i / rate
    if (t <= 0.41 || t >= 0.45)
      tail.setInt16(i * 2, Math.round(7000 * Math.sin(2 * Math.PI * t * 261.63)), true)
  }
  return {
    pcm,
    notes: [
      [offset, offset + 200, 60, 70],
      [offset + 230, offset + 410, 61, 70],
      [offset + 450, offset + 630, 60, 70],
      [offset + 660, offset + 870, 60, 70],
    ],
    levels: [-3000, -2200, -2500, -2500],
  }
}

test('正式 WASM 处理曲首与第六分钟末尾一致，保留换气与同键间隔', () => {
  const first = analyze(engine, task())
  expect(first.map((row) => row[2])).toEqual([230, 410, 630, 870])
  expect(first[0]![1]).toBeGreaterThan(70)
  expect(first[1]![1]).toBeLessThan(70)
  const offset = 359000
  expect(analyze(engine, task(offset))).toEqual(
    first.map(([key, velocity, end]) => [key, velocity, end! + offset]),
  )
})

test('拒绝损坏的采样、重叠音符、无效电平和超时长任务', () => {
  const input = task()
  for (const changed of [
    { pcm: new ArrayBuffer(1) },
    { pcm: new ArrayBuffer(360 * rate * 2 + 2) },
    { levels: [0] },
    { levels: [1, -2200, -2500, -2500] },
    { notes: [...input.notes].reverse() },
  ])
    expect(() => analyze(engine, { ...input, ...changed })).toThrow()
})

test('网页按元音安排同键抬指，保留长换气、句首、句尾和原调，长曲尾部没有累计漂移', () => {
  function repeat(offset: number) {
    const { pcm } = task(offset)
    const notes: EnhancementTask['notes'] = [
      [offset, offset + 200, 60, 67],
      [offset + 200, offset + 438, 60, 70],
      [offset + 438, offset + 670, 60, 74],
      [offset + 850, offset + 980, 60, 75],
    ]
    const result = analyze(engine, { pcm, notes, mode: 'timing' })
    return result.map(([k, v, b, a]) => [k, v, b! - offset, a! - offset])
  }
  const first = repeat(0)
  expect(first[0]![3]).toBe(0)
  expect(first[0]![2]).toBeLessThan(200)
  expect(first[1]![3]).toBe(200)
  expect(first[2]![3]).toBeGreaterThan(438)
  expect(first[1]![2]).toBeLessThan(first[2]![3]!)
  expect(first[2]![2]).toBe(670)
  expect(first[3]).toEqual([60, 75, 980, 850])
  expect(repeat(359000)).toEqual(first)
})

test('短转音、无声和重叠输入不被当作同键再击', () => {
  const pcm = new ArrayBuffer(44100)
  const notes: EnhancementTask['notes'] = [
    [0, 240, 60, 76],
    [240, 270, 61, 70],
    [270, 480, 60, 67],
    [480, 850, 60, 70],
  ]
  expect(analyze(engine, { pcm, notes, mode: 'performance' })).toEqual(
    notes.map(([a, b, k, v]) => [k, v, b, a]),
  )
  expect(() => analyze(engine, { pcm, notes: notes.slice().reverse(), mode: 'timing' })).toThrow()
})

// 仅用合成的泛音列检验声部。三次之间有整段静音，时间轴故意不对齐网格。
function layered(keys: number[], lower = 0, upper = 0, refKey = 63) {
  const notes: EnhancementTask['notes'] = []
  const pcm = new ArrayBuffer(13 * rate * 2)
  const samples = new DataView(pcm)
  for (let take = 0; take < 3; take++) {
    for (const [j, key] of keys.entries()) {
      const start = take * 5100 + j * 285
      const target = take === 1 && j === 2 ? refKey : key
      const sung = take < 2 ? target : key
      const end = start + 273
      notes.push([start, end, target, 70])
      for (let i = Math.ceil((start * rate) / 1000); i < (end * rate) / 1000; i++) {
        function vowel(k: number) {
          const x = ((2 * Math.PI * 440 * 2 ** ((k - 69) / 12)) / rate) * i
          return Math.sin(x) + 0.52 * Math.sin(x * 2) + 0.36 * Math.sin(x * 3)
        }
        let sample = vowel(sung)
        if (take === 2 && j >= 2 && j < keys.length - 2)
          sample += lower * vowel(sung - 12) + upper * vowel(sung + 4)
        samples.setInt16(2 * i, Math.round(sample * 5200), true)
      }
    }
  }
  return { pcm, notes, mode: 'layers' as const }
}

test('叠唱抢先跳到和声时，须有两遍相同上下文与本次基音、谐波共同作证', () => {
  const input = layered([61, 60, 63, 66, 65], 0, 0.43)
  input.notes[12]![2] = 67
  const result = analyze(engine, input)
  expect(result[12]).toEqual([63, 70, input.notes[12]![1], input.notes[12]![0]])
  // 同一句只出现过一次，或本次和声势均力敌，均不代选主唱。
  input.notes[0]![2]++
  expect(analyze(engine, input)[12]![0]).toBe(67)
  const dual = layered([61, 60, 63, 66, 65], 0, 1)
  dual.notes[12]![2] = 67
  expect(analyze(engine, dual)[12]![0]).toBe(67)
  const opposed = layered([61, 60, 63, 66, 65], 0, 0.4, 67)
  opposed.notes[12]![2] = 67
  expect(analyze(engine, opposed)[12]![0]).toBe(67)
})

test('连续掉八度须整组有证据，两边跨气口或能听到真正低声部时保持原键', () => {
  const keys = [60, 61, 63, 64, 65, 64]
  for (const lower of [0, 0.8]) {
    const input = layered(keys, lower)
    input.notes[14]![2] -= 12
    input.notes[15]![2] -= 12
    const result = analyze(engine, input)
    expect(result.slice(14, 16).map(([key]) => key)).toEqual(lower ? [51, 52] : [63, 64])
    if (!lower) {
      input.notes[13]![1] -= 115
      expect(
        analyze(engine, input)
          .slice(14, 16)
          .map(([key]) => key),
      ).toEqual([51, 52])
    }
  }
})

test('参考段只有谱面相同、实际未唱出高音时，不据此抬高八度', () => {
  const input = layered([60, 61, 63, 64, 65, 64], 0.2)
  input.notes[14]![2] -= 12
  input.notes[15]![2] -= 12
  new Int16Array(input.pcm).fill(0, 0, 220500)
  expect(
    analyze(engine, input)
      .slice(14, 16)
      .map(([key]) => key),
  ).toEqual([51, 52])
})

test('仅一遍参照时要匹配至少五个连续音，弱低声部和跨换气的参照都不抬高', () => {
  function once(lower = 0) {
    const input = layered([60, 61, 63, 64, 65, 64], lower)
    input.notes[2]![2] = 67
    input.notes[14]![2] -= 12
    input.notes[15]![2] -= 12
    return input
  }
  const keys = (input: ReturnType<typeof once>) =>
    analyze(engine, input)
      .slice(14, 16)
      .map(([key]) => key)
  expect(keys(once())).toEqual([63, 64])
  expect(keys(once(0.2))).toEqual([51, 52])
  const brief = once()
  brief.notes[6]![2]++
  brief.notes[11]![2]++
  expect(keys(brief)).toEqual([51, 52])
  const breath = once()
  breath.notes[7]![1] -= 115
  expect(keys(breath)).toEqual([51, 52])
  const single = once()
  single.notes[15]![2] += 12
  expect(keys(single)).toEqual([63, 64])
  single.notes[6]![2]++
  expect(keys(single)).toEqual([51, 64])
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

test('取消与超时都会终止后台处理，允许重新开始', async () => {
  vi.useFakeTimers()
  const terminate = vi.fn()
  const postMessage = vi.fn()
  vi.stubGlobal('location', { href: 'https://localhost/' })
  vi.stubGlobal(
    'Worker',
    class {
      terminate = terminate
      postMessage = postMessage
    },
  )
  const controller = new AbortController()
  const input = task()
  const pending = runEnhancement(input, controller.signal)
  expect(postMessage).toHaveBeenCalledWith(
    { task: input, url: expect.stringMatching(/^https:\/\/localhost\//) },
    [input.pcm],
  )
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  await expect(runEnhancement(input, controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  })
  expect(postMessage).toHaveBeenCalledTimes(1)
  const retry = runEnhancement(task(), new AbortController().signal)
  vi.advanceTimersByTime(90000)
  await expect(retry).rejects.toThrow('桌面工具')
  expect(terminate).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})
