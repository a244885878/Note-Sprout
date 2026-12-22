// 原速秒数为步长，音高相对当前 MIDI 音符，力度相对该音的平均响度。
export type Expression = { step: number; cents: number[]; levels: number[] }

export function readExpression(input: unknown, milliseconds: number): Expression | undefined {
  if (!input || typeof input !== 'object') return
  const { step, cents, levels } = input as Partial<Expression>
  if (step !== 0.02 && step !== 0.04 && step !== 0.08) return
  const length = Math.ceil(milliseconds / (step * 1000))
  if (
    !Array.isArray(cents) ||
    !Array.isArray(levels) ||
    cents.length !== length ||
    levels.length !== length ||
    !cents.every((n) => Number.isFinite(n) && Math.abs(n) <= 90) ||
    !levels.every((n) => Number.isFinite(n) && n >= 0.55 && n <= 1.2)
  )
    return
  return { step, cents, levels }
}
