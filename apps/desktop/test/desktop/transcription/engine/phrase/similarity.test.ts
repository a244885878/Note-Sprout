import { expect, it } from 'vitest'
import { pair, type Pulse } from '../fixture'
import { checkRecording } from '../../../../../electron/renderer/transcription/engine/input'
import { gather } from '../../../../../electron/renderer/transcription/engine/evidence/blend'
import { similarity } from '../../../../../electron/renderer/transcription/engine/phrase/similarity'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'

function burst(at: number) {
  return Array.from({ length: 12 }, (_, i) => ({
    at: at + i * 260,
    end: at + i * 260 + 225,
    key: 50 + ((i * 5) % 9),
  }))
}
function sound(pattern: Pulse[], duration = 11600) {
  const s = pair(duration, pattern)
  return gather(s, checkRecording(s))
}

it('只有一个片段、静音或相同的长音无法证明出现了相似乐句', () => {
  for (const data of [
    sound(burst(120), 4350),
    sound([]),
    sound([{ at: 500, end: 10800, key: 55 }]),
  ]) {
    expect(Math.max(...similarity(data).weight)).toBe(0)
  }
})
it('按声学轮廓找到远处的重复发声，允许不落在固定块首', () => {
  const points = sound([...burst(420), ...burst(6610)])
  const { target, weight } = similarity(points)
  const center = 196
  expect(Math.abs(target[center]! - center - 619)).toBeLessThanOrEqual(3)
  expect(weight[center]).toBeGreaterThan(0.4)
  expect(weight.every((v) => v >= 0 && v <= 1)).toBe(true)
})
it('相似段落只能弱化局部歧义，不能替换一次不同的发音或凭空补音', () => {
  const a = burst(360),
    b = burst(6550)
  b[5]!.key += 7
  b.splice(8, 1)
  const result = transcribe(pair(10900, [...a, ...b]))
  const second = result.notes.filter(([t]) => t >= 6000)
  expect(second.map((n) => n[2])).toEqual(b.map((n) => n.key))
  expect(second.some(([s, e]) => s < 8800 && e > 8700)).toBe(false)
})
