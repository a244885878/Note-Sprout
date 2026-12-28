import type { DemoTrack } from '../../src/piano/legato'
import type { Song } from '../../src/library/catalog'
import type { Studio } from '../host/bridge'
import type { PreviewNote } from '../host/previewRequest'
import { ClipError } from './compare/levels'

export type Shape = { line: Int32Array; plan: Int32Array }
export function encoded(track: DemoTrack) {
  const line = new Int32Array(track.length * 4)
  track.forEach((note, i) => {
    line[4 * i] = Math.round(note.start * 1000)
    line[4 * i + 1] = Math.round((note.start + note.seconds) * 1000)
    line[4 * i + 2] = note.midi
    line[4 * i + 3] = note.velocity
  })
  return line
}

export async function phrasePlan({ solo }: Song, run: Studio['phrasing']): Promise<Shape> {
  if (!solo.demo?.length || solo.instrumental || solo.picking)
    throw new ClipError('请选择有逐音示范的单声部旋律谱。')
  const line = encoded(solo.demo)
  const plan = await run(Math.round(solo.eighth * 2e6), line)
  if (!(plan instanceof Int32Array) || plan.length !== line.length)
    throw new ClipError('无法计算乐句，请检查曲谱或重试。')
  return { line, plan }
}

// 先按写入谱面的力度选样本，再改触键增益，避免把采样档位切换混入力度实验。
// 原生采样器幅度与力度的 1.3 次方成比例。
export function shapedVelocity(velocity: number, centiDb: number) {
  return Math.min(127, velocity * 10 ** (centiDb / 2600))
}

export function interpret(shape: Shape, events: PreviewNote[], indexes: number[]) {
  if (events.length !== indexes.length) throw new ClipError('请重新选择演奏片段。')
  return events.map((note, i) => {
    const j = indexes[i]! * 4
    if (note.midi !== shape.line[j + 2]) throw new ClipError('乐句与曲谱不一致。')
    return { ...note, velocity: shapedVelocity(note.velocity, shape.plan[j + 2]!) }
  })
}
export function phraseSummary(shape: Shape, indexes: number[]) {
  let accents = 0,
    lights = 0,
    changes = 0
  const groups = new Set<number>()
  for (const i of indexes) {
    groups.add(shape.plan[4 * i]!)
    if (shape.plan[4 * i + 1] === 1) accents++
    if (shape.plan[4 * i + 1] === 2) lights++
    if (shape.plan[4 * i + 2]) changes++
  }
  return (
    '本段涉及 ' +
    groups.size +
    ' 句，含 ' +
    accents +
    ' 个重音、' +
    lights +
    ' 个轻音。共调整 ' +
    changes +
    ' 个音的力度。'
  )
}

// 只保留这次明确选择的演奏计划。按完整示范轨核对，避免换曲、修订或移调时串用。
let active: Shape | undefined
let matched = new WeakMap<DemoTrack, boolean>()
export function activateShape(shape?: Shape) {
  active = shape
  matched = new WeakMap()
}
export function selectedShape(track: DemoTrack) {
  if (!active || track.length * 4 !== active.line.length) return
  if (!matched.has(track)) {
    const line = active.line
    matched.set(
      track,
      encoded(track).every((value, i) => value === line[i]),
    )
  }
  if (matched.get(track)) return active
}
