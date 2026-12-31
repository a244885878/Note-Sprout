import { expect, it } from 'vitest'
import { compareWindow } from './window'
import type { Note } from './alignment'

it('按起点计数，跨入窗口的延音只参与时长比较，跨出不多计', () => {
  const ref: Note[] = [
    [0, 320, 60],
    [345, 530, 62],
    [640, 730, 62],
  ]
  const played: Note[] = [
    [60, 310, 60],
    [350, 510, 62],
    [550, 670, 64],
  ]
  expect(compareWindow(ref, played, { start: 250, end: 640 })).toMatchObject({
    correct: 1,
    extra: 1,
    voiced: 255,
    silentInside: 35,
    falseSound: 90,
  })
})

it('对两路同时屏蔽有争议的起音，时间覆盖仍按有效区间分别计算', () => {
  const ref: Note[] = [
      [25, 250, 58],
      [250, 700, 59],
    ],
    played: Note[] = [
      [30, 245, 58],
      [265, 530, 60],
    ]
  expect(compareWindow(ref, played, { start: 0, end: 650, ignore: [[235, 280]] })).toMatchObject({
    correct: 1,
    extra: 0,
    missing: 0,
    wrong: 0,
    voiced: 580,
    silentInside: 125,
    pitchMismatch: 250,
  })
  expect(() =>
    compareWindow(ref, played, {
      start: 0,
      end: 7,
      ignore: [
        [1, 6],
        [3, 7],
      ],
    }),
  ).toThrow()
  expect(() => compareWindow(ref, played, { start: 0, end: 0 })).toThrow()
})

it('屏蔽区间不能凭空产生一次连续同音和断连', () => {
  const ref: Note[] = [
      [0, 150, 58],
      [150, 200, 59],
      [200, 400, 58],
    ],
    played: Note[] = [
      [10, 110, 58],
      [210, 340, 58],
    ]
  expect(compareWindow(ref, played, { start: 0, end: 400, ignore: [[140, 195]] })).toMatchObject({
    correct: 2,
    extra: 0,
    missing: 0,
    wrong: 0,
    repeats: 0,
    broken: 0,
  })
})

it('窗口或遮蔽截断的结束时间不计入时长误差', () => {
  for (const w of [
    { start: 0, end: 180 },
    { start: 0, end: 500, ignore: [[180, 500] as const] },
  ]) {
    const result = compareWindow([[100, 200, 64]], [[100, 450, 64]], w)
    expect(result).toMatchObject({ correct: 1, comparableEnds: 0, endError: 0 })
  }
})
it('两侧音高出错也照样计算句内空白，极短碎音不能掩盖余下的长间隙', () => {
  const ref: Note[] = [
    [100, 300, 64],
    [300, 480, 67],
  ]
  for (const key of [67, 68])
    expect(
      compareWindow(
        ref,
        [
          [100, 205, 64],
          [300, 480, key],
        ],
        { start: 50, end: 490 },
      ),
    ).toMatchObject({ broken: 1, brokenMs: 95 })
  expect(
    compareWindow(
      ref,
      [
        [100, 205, 64],
        [205, 210, 60],
        [300, 480, 67],
      ],
      { start: 50, end: 490 },
    ),
  ).toMatchObject({ broken: 1, brokenMs: 90 })
  expect(
    compareWindow(
      ref,
      [
        [100, 205, 64],
        [300, 480, 67],
      ],
      { start: 50, end: 490, ignore: [[220, 265]] },
    ),
  ).toMatchObject({ broken: 0 })
})

it('可信配对优先，争议起音在边缘只允许解释一个剩余音', () => {
  const w = { start: 0, end: 400, ignore: [[140, 205] as const] }
  const ref: Note[] = [
    [100, 170, 64],
    [180, 260, 65],
  ]
  expect(
    compareWindow(
      ref,
      [
        [135, 214, 64],
        [224, 260, 65],
      ],
      w,
    ),
  ).toMatchObject({ correct: 1, missing: 0, extra: 0, uncertainExtra: 1 })
  expect(
    compareWindow(
      ref,
      [
        [100, 180, 64],
        [206, 217, 65],
        [225, 260, 65],
      ],
      w,
    ),
  ).toMatchObject({ correct: 1, extra: 1, uncertainExtra: 1 })
  expect(compareWindow(ref, [[145, 214, 64]], w)).toMatchObject({ missing: 1, uncertainMissing: 1 })
})
