import { expect, test } from 'vitest'
import { beats, layout, notePose, sceneTime, staffHeight } from '../../src/opening/motion'

test.each([
  [1440, 900, 50, 19, 33],
  [820, 1180, 29, 33, 30],
  [390, 844, 14, 15, 21],
  [844, 390, 30, 10, 28],
])('开场在 %d × %d 下落在谱线上，最终与页眉标志重合', (width, height, left, top, size) => {
  const stage = layout({ width, height }, { left, top, width: size })
  for (const beat of beats) {
    const { x, y } = notePose(stage, beat.time)
    expect(x).toBeCloseTo(beat.x * stage.stride)
    expect(Math.abs(y - staffHeight(beat.x, beat.time))).toBeLessThan(1)
  }
  // 图标以 44 × 48 绘制，符头相对图标左上角在 (15.5, 38.5)。
  const end = notePose(stage, sceneTime(2.58))
  expect((end.x - 15.5 * end.scale) * stage.unit).toBeCloseTo(left)
  expect((end.y - 38.5 * end.scale) * stage.unit + stage.top).toBeCloseTo(top)
  expect(end.scale * stage.unit * 44).toBeCloseTo(size)
  expect(end.stretch).toBeCloseTo(1)
  expect(end.angle).toBeCloseTo(0)
})
