import { compileScore } from '../../library/score/score'

// 原创短曲《窗台上的芽》。每格是一个八分音符，空位延长前音。
// 第二列是每次起音的力度，静音位不占力度值。
const bars = [
  [
    [60, 64, 67, null, 69, 67, 64, null],
    [52, 65, 76, 83, 70, 58],
  ],
  [
    [62, 65, 69, 72, 71, null, 67, null],
    [55, 66, 74, 88, 78, 66],
  ],
  [
    [64, 67, 72, null, 74, 72, 69, 65],
    [61, 72, 92, 99, 84, 70, 55],
  ],
  [
    [64, 62, 59, null, 60, null, null, null],
    [68, 64, 54, 48],
  ],
  [
    [67, 69, 72, null, 74, 76, 77, null],
    [64, 79, 94, 84, 75, 62],
  ],
  [
    [76, 74, 72, null, 71, 69, 67, null],
    [65, 78, 96, 88, 72, 58],
  ],
  [
    [64, 65, 67, 69, 67, null, 62, null],
    [60, 68, 77, 89, 74, 59],
  ],
  [
    [65, 64, 59, null, 60, null, null, null],
    [75, 62, 55, 47],
  ],
] as const

export const original = compileScore(bars, 94)
export const { notes, eighth, totalSlots, measures, pageFor } = original
