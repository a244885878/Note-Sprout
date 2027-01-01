import { expect, it } from 'vitest'
import {
  context,
  timingWidth,
  validateNative,
  width,
} from '../../../../../../electron/renderer/transcription/engine/calibration/transition/context.ts'
import { lane } from '../../../engine/fixture.ts'

const edge = { repeat: 0.2, onset: 0.6, detached: false }

function measured(shift: number, timing = false) {
  const f = lane(1000)
  f.world.fill((64 + shift) * 100)
  for (let j = 0; j < f.swift.length; j += 2) f.swift.set([63.5 + shift, 0.75], j)
  const local = new Float32Array(400)
  for (let j = 0; j < 100; j++)
    local.set([63.25 + shift, 0.5, j < 48 ? 63 + shift : 64 + shift, 0.75], j * 4)
  return context(f, local, 100, timing)
}

it('四路读数分别投给相邻键，换调后输入一致，前后窗口顺序可复核', () => {
  const read = measured(0)
  const a = read(48, 63, 64, edge).slice()
  expect(a.length).toBe(width)
  expect([...a.slice(7, 11)]).toEqual([0.375, 0, 0.375, 0.75])
  expect([...a.slice(15, 19)]).toEqual([0.375, 0, 0.375, 0])
  expect([...a.slice(23, 27)]).toEqual([0.375, 1, 0.125, 0])
  expect([...a.slice(31, 35)]).toEqual([0.375, 1, 0.125, 0.75])
  expect(measured(12)(48, 75, 76, edge)).toEqual(a)
  expect(read(0, 63, 64, edge)[22]).toBe(0.75)
  expect(read(99, 63, 64, edge)[26]).toBe(0.75)
  expect(read(48, 63, 64, edge)).toEqual(a)
})

it('拒绝错位、非数值、越界或无音高却有强度的本机测量', () => {
  expect(() => validateNative(new Float32Array(3), 1)).toThrow()
  for (const values of [
    [60, NaN, 0, 0],
    [109, 1, 61, 1],
    [0, 0.1, 64, 0.8],
    [65, 1, 66, -0.1],
    [63, 0, 60, 1.5],
  ])
    expect(() => validateNative(Float32Array.from(values), 1)).toThrow()
})

it('换键中心窗只平均紧邻的左右两帧，保留旧窗并独立对齐两个键', () => {
  const before = measured(0)(48, 63, 64, edge)
  const read = measured(0, true)
  const at = read(48, 63, 64, edge).slice()
  expect(at).toHaveLength(timingWidth)
  expect(at.slice(0, 23)).toEqual(before.slice(0, 23))
  expect(at.slice(27, 43)).toEqual(before.slice(23))
  expect([...at.slice(23, 27)]).toEqual([0.375, 0, 0.375, 0.375])
  expect([...at.slice(43)]).toEqual([0.375, 1, 0.125, 0.375])
  expect(measured(12, true)(48, 75, 76, edge)).toEqual(at)
  expect(read(0, 63, 64, edge)[26]).toBe(0.75)
  expect(read(99, 63, 64, edge)[46]).toBe(0.75)
  expect(read(48, 63, 64, edge)).toEqual(at)
})
