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
  // 只在生成演奏轨时推算，示范、跟练和演奏共用，不写入曲谱。
  run?: { density: number; weight: number; linked: number }
  repeatTouch?: number
  legatoTouch?: number
}

const unit = (v: number) => Math.min(1, Math.max(0, v))

// 从同一口气内的落键间隔判断快句。长音、换气和手动改过的音都会
// 切断相邻关系。用局部力度找重心，避免在切分音上另加固定拍头。
function fastPassage(track: DemoEvent[], index: number) {
  const current = track[index]!
  if (current.expression?.backingDb === undefined) return
  let mass = 0,
    strength = 0,
    linked = 0
  for (const direction of [-1, 1]) {
    let prior = current
    for (let step = 1; step <= 3; step++) {
      const other = track[index + step * direction]
      if (other?.expression?.backingDb === undefined) break
      const left = direction < 0 ? other : prior
      const right = direction < 0 ? prior : other
      const interval = right.start - left.start
      const gap = interval - left.seconds
      if (interval > 0.34 || gap > 0.075) break
      const amount = unit((0.34 - interval) / 0.12) * unit((0.075 - gap) / 0.045)
      mass += amount
      strength += amount * other.velocity
      if (direction < 0 && step === 1) {
        const dip = other.expression.pianoDipDb
        const continuity = Math.min(other.expression.levels.at(-1)!, current.expression.levels[0]!)
        linked = amount * (dip === undefined ? unit((continuity - 0.4) / 0.5) : unit(1 - dip / 5))
      }
      prior = other
    }
  }
  const density = unit((mass - 1.4) / 2.1)
  if (!density) return
  const weight = unit(0.5 + (current.velocity - strength / mass) / 24)
  return { density, weight, linked }
}

export function demoTrack(events: Phrasing, expression?: unknown): DemoEvent[] {
  const curves =
    Array.isArray(expression) && expression.length === events.length ? expression : undefined
  const track: DemoEvent[] = events.map(([start, end, midi, velocity], index) => ({
    start: start / 1000,
    seconds: (end - start) / 1000,
    midi,
    velocity,
    expression: readExpression(curves?.[index], end - start),
  }))
  if (curves)
    track.forEach((note, i) => {
      // 同键连唱时，前一字收了多少声决定是否贴键，后一字的轻重决定
      // 这一击保留多少槌声。休止、人工改谱和没有分轨的曲目不推断。
      const prev = track[i - 1]
      const dip = prev?.expression?.pianoDipDb
      if (
        prev &&
        dip !== undefined &&
        dip < 5 &&
        prev.expression?.backingDb !== undefined &&
        note.expression?.backingDb !== undefined &&
        note.start - prev.start - prev.seconds < 0.025
      ) {
        const difference = prev.velocity - note.velocity
        if (prev.midi === note.midi && dip < 4) {
          const lighter = unit(0.5 + difference / 26)
          note.repeatTouch = (1 - dip / 4) * (0.3 + 0.7 * lighter)
        }
        // 同一口气内由重到轻时贴键。前一字已经收声，或高精度
        // 曲线已被手工编辑清掉时，保留下一次清晰的落键。
        const tail = prev.expression.levels.at(-1) ?? 0
        const connected = unit(1 - dip / 5) * unit((tail - 0.3) / 0.5)
        if (connected > 0)
          note.legatoTouch = connected * (0.35 + 0.65 * unit(0.58 + difference / 32))
      }
      const run = fastPassage(track, i)
      if (run) note.run = run
    })
  return track
}
