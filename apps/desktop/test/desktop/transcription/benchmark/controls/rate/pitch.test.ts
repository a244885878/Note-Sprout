import { it, expect } from 'vitest'
import { lane } from '../../../engine/fixture'
import { pitchCheck } from './pitch'
import { ratio } from './transfer'

it('按各自原生时钟读取中间音高，不把不完整音或边缘过渡计入', () => {
  const x = lane(900, [
    { at: 200, end: 400, key: 52 },
    { at: 400, end: 800, key: 68 },
  ])
  const y = lane(900 * ratio, [
    { at: 200 * ratio, end: 400 * ratio, key: 49 },
    { at: 400 * ratio, end: 800 * ratio, key: 66 },
  ])
  const ref = [
    [200, 400, 52],
    [400, 580, 68],
    [600, 800, 68],
  ] as [number, number, number][]
  const result = pitchCheck(x, y, ref, [{ start: 0, end: 900, ignore: [[700, 710]] }])
  expect(result.expected).toBe(2)
  for (const m of Object.values(result.byModel))
    expect(m).toEqual({
      both: 1,
      originalOnly: 1,
      slowOnly: 0,
      neither: 0,
      noOriginal: 0,
      noSlow: 0,
    })
})

it('分开计入缺测及并列，不能用参照挑选平票键或把停唱补成音', () => {
  const x = lane(500)
  const y = lane(500 * ratio, [{ at: 0, end: 500 * ratio, key: 63 }])
  x.polyphony.fill(123)
  const result = pitchCheck(
    x,
    y,
    [
      [0, 200, 66],
      [270, 500, 70],
    ],
    [{ start: 0, end: 500 }],
  )
  for (const m of Object.values(result.byModel)) {
    expect(m.noOriginal).toBe(2)
    expect(m.noSlow).toBe(0)
    expect(m.slowOnly).toBe(1)
    expect(m.neither).toBe(1)
  }
})
