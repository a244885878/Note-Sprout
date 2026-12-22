// 原速秒数为步长，音高相对当前 MIDI 音符，力度相对该音的平均响度。
export type Expression = { step: number; cents: number[]; levels: number[]; brightness?: number[] }

export function readExpression(input: unknown, milliseconds: number): Expression | undefined {
  if (!input || typeof input !== 'object') return
  const { step, cents, levels, brightness } = input as Partial<Expression>
  if (step !== 0.01 && step !== 0.02 && step !== 0.04 && step !== 0.08) return
  const length = Math.ceil(milliseconds / (step * 1000))
  if (
    !Array.isArray(cents) ||
    !Array.isArray(levels) ||
    cents.length !== length ||
    levels.length !== length ||
    !cents.every((n) => Number.isFinite(n) && Math.abs(n) <= 350) ||
    !levels.every((n) => Number.isFinite(n) && n >= 0.08 && n <= 1.2)
  )
    return
  if (
    Array.isArray(brightness) &&
    brightness.length === length &&
    brightness.every((n) => Number.isInteger(n) && n >= 0 && n <= 100)
  )
    return { step, cents, levels, brightness }
  return { step, cents, levels }
}
