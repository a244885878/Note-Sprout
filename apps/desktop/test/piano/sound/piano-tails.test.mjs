import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

// 24 kHz 的 512 点汉宁窗。按 Goertzel 算法测量 1.5–5.15 kHz 的能量占比，
// 直接检查用户收到的采样，不能只验证播放时设置的滤波频率。
function attackDb(mid) {
  let high = 0
  let total = 0
  for (let start = 0; start + 512 <= mid.length; start += 512) {
    const window = mid
      .slice(start, start + 512)
      .map((x, i) => x * Math.sin((Math.PI * i) / 511) ** 2)
    for (const x of window) total += 512 * x * x
    for (let bin = 32; bin < 110; bin++) {
      const a = 2 * Math.cos((2 * Math.PI * bin) / 512)
      let s1 = 0
      let s2 = 0
      for (const x of window) {
        const s = x + a * s1 - s2
        s2 = s1
        s1 = s
      }
      high += 2 * (s1 * s1 + s2 * s2 - a * s1 * s2)
    }
  }
  return 10 * Math.log10(high / total)
}

test('主奏钢琴保留三档琴槌亮度，音身一致且中音区轻击仍能听清', () => {
  const bank = readFileSync(new URL('../../../src/assets/Grand.bin', import.meta.url))
  const end = 6 + Number(bank.toString('utf8', 0, 6))
  const layers = JSON.parse(bank.toString('utf8', 6, end))
  const levels = ['gentle', 'normal', 'firm'].map((layer) => {
    const bright = []
    expect(layers[layer].map(([key]) => key)).toEqual(
      Array.from({ length: 11 }, (_, i) => 41 + 4 * i),
    )
    for (const [key, , offset, frames] of layers[layer]) {
      const sample = (i) => bank.readInt16LE(end + offset + i * 2) / 32768
      const mid = Float64Array.from(
        { length: 2880 },
        (_, i) => (sample(i + 480) + sample(i + 480 + frames)) / 2,
      )
      const rms = Math.sqrt(mid.reduce((sum, x) => sum + x * x, 0) / mid.length)
      expect(rms, layer + ' ' + key).toBeCloseTo(0.133, 3)
      if (key >= 49 && key <= 73) bright.push(attackDb(mid))
    }
    expect(Math.min(...bright)).toBeGreaterThan(-18)
    expect(Math.max(...bright)).toBeLessThan(-7)
    return bright.reduce((a, b) => a + b, 0) / bright.length
  })
  expect(levels[1] - levels[0]).toBeGreaterThan(2)
  expect(levels[2]).toBeGreaterThan(levels[1])
})

test('主奏采样包含完整的落槌和双声道长按循环，循环的有效音高回到原键', () => {
  const bank = readFileSync(new URL('../../../src/assets/Grand.bin', import.meta.url))
  const end = 6 + Number(bank.toString('utf8', 0, 6))
  const layers = JSON.parse(bank.toString('utf8', 6, end))
  for (const rows of Object.values(layers)) {
    for (const [key, hz, offset, frames, loop, tuning, channels] of rows) {
      const length = (frames - loop) / 24000
      expect(length).toBeGreaterThan(0.24)
      expect(loop / 24000).toBeGreaterThan(0.76)
      expect(channels).toBe(2)
      const [at, cents] = tuning.at(-1)
      expect(at).toBeCloseTo(loop / 24000, 3)
      const loopHz = Math.round(hz * length) / length
      expect(1200 * Math.log2(loopHz / hz) + cents).toBeCloseTo(0, 1)
      for (let channel = 0; channel < channels; channel++) {
        const sample = (i) => bank.readInt16LE(end + offset + (channel * frames + i) * 2) / 32768
        expect(Math.abs(sample(0))).toBeLessThan(0.001)
        // 对比接缝与循环区内的自然斜率，两个声道应各自衔接。
        let step = 0
        for (let i = loop + 1; i < frames; i++) {
          step = Math.max(step, Math.abs(sample(i) - sample(i - 1)))
        }
        expect(Math.abs(sample(loop) - sample(frames - 1)), 'MIDI ' + key).toBeLessThan(step * 1.2)
      }
    }
  }
})

test('高音钢琴采样在踏板保留的尾段没有二次强起音', () => {
  const bank = readFileSync(new URL('../../../src/assets/FluidR3.bin', import.meta.url))
  const end = 6 + Number(bank.toString('utf8', 0, 6))
  const { piano } = JSON.parse(bank.toString('utf8', 6, end))
  const zones = piano.filter(([key]) => key >= 72)
  expect(zones.length).toBeGreaterThan(0)
  // 实际 PCM16 上用 100 ms 窗、40 ms 步长检查余音，避开琴槌和循环区。
  for (const [key, , offset, , loop] of zones) {
    let low = Infinity
    for (let start = 5760; start + 2400 < loop; start += 960) {
      let power = 0
      for (let i = start; i < start + 2400; i++) {
        power += bank.readInt16LE(end + offset + i * 2) ** 2
      }
      low = Math.min(low, power)
      const rise = 10 * Math.log10(power / Math.max(low, 1))
      expect(rise, `MIDI ${key} 在 ${start / 24} ms 的回升`).toBeLessThan(4)
    }
  }
})
