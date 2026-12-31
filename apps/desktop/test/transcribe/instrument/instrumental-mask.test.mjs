import { readFileSync } from 'node:fs'
import { expect, test, vi } from 'vitest'
import { subtractLead } from '../../../public/pitch/instrumental.mjs'

// 构建时 prepare:voice 会复制这份 FFT。测试不需要下载分轨权重。
vi.mock('../../../public/engine/fft.js', async () => import('demucs-web/fft'))

function sample() {
  const bank = readFileSync(new URL('../../../src/assets/FluidR3.bin', import.meta.url))
  const end = Number(bank.toString('utf8', 0, 6)) + 6
  const index = JSON.parse(bank.toString('utf8', 6, end))
  const [midi, , offset, count] = index.piano.find(([key]) => key >= 60)
  const source = new DataView(bank.buffer, bank.byteOffset + end + offset, count * 2)
  const frames = Math.floor((count * 22050) / 24000)
  const lead = Int16Array.from({ length: frames }, (_, i) =>
    source.getInt16(2 * Math.floor((i * 24000) / 22050), true),
  )
  const stereo = Int16Array.from({ length: frames * 2 }, (_, i) => lead[i >> 1] / 2)
  const wav = new ArrayBuffer(44 + stereo.byteLength)
  const samples = new Int16Array(wav, 44)
  for (let i = 0; i < samples.length; i++) samples[i] = stereo[i] + (i % 2 ? -123 : 123)
  return { midi, wav, stereo, samples, center: lead.map((v) => v / 2) }
}

test('真实钢琴采样可作为主奏，短暂检测空隙不回弹，左右声道差和长度不变', () => {
  const { midi, wav, stereo, samples, center } = sample()
  const notes = [
    { start: 0, end: 0.36, midi },
    { start: 0.55, end: 1.12, midi },
  ]
  const bytes = wav.byteLength
  const out = subtractLead(wav, stereo, notes, false, center)
  expect(out.byteLength).toBe(bytes)
  let lead = 0,
    residual = 0,
    width = 0
  for (let j = 0; j < center.length; j++) {
    const sum = (samples[2 * j] + samples[2 * j + 1]) / 2
    lead += center[j] ** 2
    residual += sum ** 2
    width = Math.max(width, Math.abs(samples[2 * j] - samples[2 * j + 1] - 246))
  }
  expect(width).toBe(0)
  expect(residual / lead).toBeLessThan(0.04)
})

test('没有主奏或只有左右声场时不改动伴奏', () => {
  const { wav, samples, stereo, midi } = sample()
  const saved = wav.slice(0)
  subtractLead(wav, stereo, [], false)
  expect(Buffer.compare(Buffer.from(saved), Buffer.from(wav))).toBe(0)
  for (let j = 1; j < stereo.length; j += 2) stereo[j] = -stereo[j - 1]
  samples.set(stereo)
  subtractLead(wav, stereo, [{ start: 0, end: 1, midi }], true)
  expect(samples.every((n, i) => n === stereo[i])).toBe(true)
})
