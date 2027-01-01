import { expect, it } from 'vitest'
import { checkPitch } from './pitch'

it('只读取当前连续可判区内的中心帧，零基频、缺帧与不同键位分别计数', () => {
  const bins = Float64Array.from([19, 45, 20, 60, 35, 0, 50, 62, 65, 65, 80, 65])
  expect(checkPitch(bins, [0, 100, 61], 20)).toBe('masked')
  expect(checkPitch(bins, [0, 100, 61], 35)).toBe('adjacent')
  expect(checkPitch(bins, [0, 100, 61], 65)).toBe('match')
  expect(checkPitch(bins, [0, 100, 64], 100)).toBe('other')
  expect(checkPitch(Float64Array.of(21, 0, 27, 0), [0, 100, 61], 100)).toBe('unvoiced')
  expect(checkPitch(Float64Array.of(80, 61), [0, 100, 61], 100)).toBe('masked')
})
