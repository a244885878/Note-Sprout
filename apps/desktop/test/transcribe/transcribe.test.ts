import { afterEach, expect, test, vi } from 'vitest'
import {
  audioExtensions,
  decodeMelody,
  maxAudioBytes,
  maxAudioSeconds,
} from '../../src/transcribe/pipeline/audio'
import { analysisRate, clearSolo, detectNotes } from '../../src/transcribe/pitch/pitch'
import { estimateTempo } from '../../src/transcribe/rhythm/tempo'

afterEach(() => vi.unstubAllGlobals())

// 带泛音与起音、衰减包络的合成旋律。0 表示静音，测试里没有外部音频。
function melody(keys: number[], seconds = 0.5, vibrato = 0) {
  const length = Math.round(seconds * analysisRate)
  return Float32Array.from({ length: keys.length * length }, (_, i) => {
    const midi = keys[Math.floor(i / length)]
    if (!midi) return 0
    const t = (i % length) / analysisRate
    const phase =
      2 * Math.PI * 440 * 2 ** ((midi - 69) / 12) * t + vibrato * Math.sin(t * Math.PI * 10)
    const gain = Math.min(1, t * 100, (seconds - t) / 0.02)
    return 0.3 * gain * (Math.sin(phase) + 0.4 * Math.sin(2 * phase))
  })
}

test('保留前奏与间隔，半音、重复起音和带轻微颤音的长音都能区分', () => {
  const notes = detectNotes(melody([0, 60, 61, 61, 0, 69, 72]))
  expect(notes.map((n) => n.midi)).toEqual([60, 61, 61, 69, 72])
  const starts = [0.5, 1, 1.5, 2.5, 3]
  notes.forEach(({ start, end }, i) => {
    expect(Math.abs(start - starts[i]!)).toBeLessThan(0.03)
    expect(Math.abs(end - starts[i]! - 0.5)).toBeLessThan(0.03)
  })
  expect(detectNotes(melody([69], 3, 0.7))).toEqual([{ midi: 69, start: 0, end: 3 }])
})

test('自动识别分散抽样，清晰单旋律可跳过分轨，保留静音前奏', () => {
  const solo = melody([0, 0, 60, 62, 64, 65, 67, 69, 71, 72], 1.5)
  expect(clearSolo(solo, solo, analysisRate)).toBe(true)
  const quiet = new Float32Array(solo.length)
  expect(clearSolo(quiet, quiet, analysisRate)).toBe(false)
  const hum = melody([60], 16)
  expect(clearSolo(hum, hum, analysisRate)).toBe(false)
})

test('和弦、独奏前奏后加入其他声部时仍需分轨', () => {
  const lead = melody([60, 62, 64, 65, 67, 69, 71, 72], 2)
  const harmony = melody([67, 69, 71, 72, 74, 76, 78, 79], 2)
  expect(clearSolo(lead, harmony, analysisRate)).toBe(false)
  const mixed = lead.map((v, i) => (i < lead.length * 0.66 ? v : v + harmony[i]!))
  expect(clearSolo(mixed, mixed, analysisRate)).toBe(false)
})

test.each([
  [0.5, 120],
  [0.75, 80],
  [1 / 3, 90],
])('每个音持续 %s 秒时合理估拍', (seconds, bpm) => {
  const notes = detectNotes(melody([60, 62, 64, 65, 67, 69, 71, 72], seconds))
  expect(notes).toHaveLength(8)
  expect(Math.abs(estimateTempo(notes) - bpm)).toBeLessThanOrEqual(1)
})

test('短片段、静音、固定偏置和宽带噪声不生成旋律', () => {
  let seed = 742
  const noise = Float32Array.from({ length: analysisRate }, () => {
    seed = (1664525 * seed + 1013904223) >>> 0
    return seed / 0x100000000 - 0.5
  })
  for (const pcm of [
    melody([60], 0.01),
    melody([0]),
    new Float32Array(analysisRate).fill(0.2),
    noise,
  ])
    expect(detectNotes(pcm)).toEqual([])
  expect(estimateTempo([])).toBe(100)
})

test('空文件、文件超限或已取消时不进入解码', async () => {
  const controller = new AbortController()
  const file = new File([], 'test.mp3')
  expect(audioExtensions).toContain('.mp3')
  await expect(decodeMelody(file, controller.signal)).rejects.toThrow('非空')
  Object.defineProperty(file, 'size', { value: maxAudioBytes + 1 })
  await expect(decodeMelody(file, controller.signal)).rejects.toThrow('64 MB')
  controller.abort()
  await expect(decodeMelody(file, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
})

test('能提前读到过长时长时拒绝整段解码，取消时及时释放本地预览', async () => {
  const audio = {
    duration: maxAudioSeconds + 1,
    removeAttribute: vi.fn(),
    load: vi.fn(),
    onloadedmetadata: vi.fn(),
  }
  const revokeObjectURL = vi.fn()
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:test', revokeObjectURL })
  vi.stubGlobal('document', { createElement: () => audio })
  const controller = new AbortController()
  const file = new File(['test'], 'test.mp3')
  const pending = decodeMelody(file, controller.signal)
  audio.onloadedmetadata()
  await expect(pending).rejects.toThrow('6 分钟')
  const second = decodeMelody(file, controller.signal)
  controller.abort()
  await expect(second).rejects.toMatchObject({ name: 'AbortError' })
  expect(revokeObjectURL).toHaveBeenCalledTimes(2)
})

test('取消后台提取后终止分析，旧结果不覆盖下次静音提示', async () => {
  const controller = new AbortController()
  const file = new File(['scale'], 'scale.wav')
  const terminate = vi.fn()
  const audio = { duration: 2, removeAttribute: vi.fn(), load: vi.fn(), onloadedmetadata: vi.fn() }
  vi.stubGlobal('document', { createElement: () => audio })
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      async decodeAudioData() {
        return {
          duration: 1,
          numberOfChannels: 1,
          length: analysisRate,
          getChannelData: () => new Float32Array(analysisRate),
        }
      }
    },
  )
  let count = 0
  vi.stubGlobal(
    'Worker',
    class {
      terminate = terminate
      onmessage = vi.fn()
      postMessage() {
        const old = ++count === 1
        if (old) controller.abort()
        queueMicrotask(() =>
          this.onmessage({
            data: { notes: old ? [{ midi: 60, start: 0, end: 1 }] : [], bpm: 100 },
          }),
        )
      }
    },
  )
  const first = decodeMelody(file, controller.signal)
  audio.onloadedmetadata()
  await expect(first).rejects.toMatchObject({ name: 'AbortError' })
  const next = decodeMelody(file, new AbortController().signal)
  audio.onloadedmetadata()
  await expect(next).rejects.toThrow('没有识别到清晰的旋律')
  expect(terminate).toHaveBeenCalled()
})
