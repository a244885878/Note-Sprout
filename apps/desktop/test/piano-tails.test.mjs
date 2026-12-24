import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

test('高音钢琴采样在踏板保留的尾段没有二次强起音', () => {
  const bank = readFileSync(new URL('../src/assets/FluidR3.bin', import.meta.url))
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
