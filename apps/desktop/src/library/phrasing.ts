import { readExpression, type Expression } from './expression'

// 原速毫秒的单声部示范轨，与用于练习和排版的八分音符网格共用时间原点。
export type Phrasing = [start: number, end: number, midi: number, velocity: number][]

export function readPhrasing(value: unknown, seconds: number): Phrasing | undefined {
  if (value === undefined) return
  let previous = 0
  if (!Array.isArray(value) || !value.length || value.length > 8000)
    throw new Error('请检查示范音符数量。')
  return value.map((item) => {
    if (!Array.isArray(item) || item.length !== 4 || !item.every(Number.isSafeInteger))
      throw new Error('请检查示范音符格式。')
    const [start, end, midi, velocity] = item
    if (
      start < previous ||
      end - start < 30 ||
      end > Math.ceil(seconds * 1000) ||
      midi < 21 ||
      midi > 108 ||
      velocity < 1 ||
      velocity > 127
    )
      throw new Error('请检查示范音符的时间、音高和力度。')
    previous = end
    return [start, end, midi, velocity]
  })
}

export type DemoEvent = {
  start: number
  seconds: number
  midi: number
  velocity: number
  expression?: Expression
}

export function demoTrack(events: Phrasing, expression?: unknown): DemoEvent[] {
  const curves =
    Array.isArray(expression) && expression.length === events.length ? expression : undefined
  return events.map(([start, end, midi, velocity], index) => ({
    start: start / 1000,
    seconds: (end - start) / 1000,
    midi,
    velocity,
    expression: readExpression(curves?.[index], end - start),
  }))
}
