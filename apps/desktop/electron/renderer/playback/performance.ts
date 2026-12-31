import type { DemoTrack } from '../../../src/piano/demo/legato'
import type { Song } from '../../../src/library/catalog/catalog'
import type { Studio } from '../../host/bridge'
import type { PreviewNote } from '../../host/preview/previewRequest'
import { shapeSections } from './sections'
import { pedalling } from '../piano/pedalling'
import { ClipError } from '../compare/listening/levels'

export type Performance = 'dynamics' | 'articulation' | 'phrasePedal' | 'sections' | 'ensemble'
export type Shape = {
  line: Int32Array
  plan: Int32Array
  mode: Performance
  sections?: ReturnType<typeof shapeSections>
  tails?: Float64Array
  tracks?: WeakSet<DemoTrack>
}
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

export async function phrasePlan(
  { solo, harmony }: Song,
  run: Studio['phrasing'],
  mode: Performance = 'dynamics',
): Promise<Shape> {
  if (!solo.demo?.length || solo.instrumental || solo.picking)
    throw new ClipError('请选择有逐音示范的单声部旋律谱。')
  const line = encoded(solo.demo)
  const plan = await run(Math.round(solo.eighth * 2e6), line)
  if (!(plan instanceof Int32Array) || plan.length !== line.length)
    throw new ClipError('无法计算乐句，请检查曲谱或重试。')
  if (mode === 'ensemble') {
    // 松键位置先确定，再按实际离键点计算踏板余响，避免两个独立实验叠加后拖过换和弦。
    const adjusted = solo.demo.map((n, i) => ({
      ...n,
      seconds: n.seconds + plan[i * 4 + 3]! / 1000,
    }))
    return {
      line,
      plan,
      mode,
      sections: shapeSections(solo.demo, plan, harmony, solo.eighth),
      tails: pedalling(adjusted, plan, harmony, solo.eighth),
      tracks: new WeakSet([solo.demo]),
    }
  }
  if (mode === 'sections') {
    const sections = shapeSections(solo.demo, plan, harmony, solo.eighth)
    if (!sections) throw new ClipError('请选择主歌和副歌都有示范音的曲谱，副歌需有标记。')
    return { line, plan, mode, sections, tracks: new WeakSet([solo.demo]) }
  }
  if (mode === 'phrasePedal') {
    if (!harmony?.length) throw new ClipError('请选择有和弦标记的旋律谱。')
    return {
      line,
      plan,
      mode,
      tails: pedalling(solo.demo, plan, harmony, solo.eighth),
      tracks: new WeakSet([solo.demo]),
    }
  }
  return { line, plan, mode }
}

// 先按写入谱面的力度选样本，再改触键增益，避免把采样档位切换混入力度实验。
// 原生采样器幅度与力度的 1.3 次方成比例。
export function shapedVelocity(velocity: number, centiDb: number) {
  return Math.min(127, velocity * 10 ** (centiDb / 2600))
}

export function phrasedTouch(shape: Shape | undefined, index: number) {
  const together = shape?.mode === 'ensemble'
  const section = shape?.sections?.gains[index] ?? 0
  const local = shape?.plan[index * 4 + 2] ?? 0
  const gain = together
    ? Math.max(-165, Math.min(155, Math.round(local * 0.9 + section * 0.8)))
    : shape?.mode === 'dynamics'
      ? local
      : section
  const lift =
    shape && (together || shape.mode === 'articulation') ? shape.plan[index * 4 + 3]! / 1000 : 0
  return { gain, lift, tail: shape?.tails?.[index] || undefined }
}
export function interpret(shape: Shape, events: PreviewNote[], indexes: number[]) {
  if (events.length !== indexes.length) throw new ClipError('请重新选择演奏片段。')
  return events.flatMap((note, i) => {
    const j = indexes[i]! * 4
    if (note.midi !== shape.line[j + 2]) throw new ClipError('乐句与曲谱不一致。')
    const { gain, lift, tail } = phrasedTouch(shape, indexes[i]!)
    const duration = note.duration + lift
    if (duration < 0.001) return []
    return [
      {
        ...note,
        ...(tail ? { tail } : {}),
        duration,
        velocity: shapedVelocity(note.velocity, gain),
      },
    ]
  })
}
export function nextFocus(shape: Shape, start: number, limit: number) {
  if (shape.mode === 'ensemble' && !shape.sections) return
  if (shape.sections) {
    const list = shape.sections.positions.map((t) => Math.min(limit, t)).filter((t) => t !== start)
    return list.find((t) => t > start) ?? list[0]
  }
  const positions: number[] = []
  for (let i = 0; i < shape.line.length / 4; i++) {
    if (!shape.tails?.[i]) continue
    const at = Math.max(0, Math.min(limit, Math.floor(shape.line[i * 4 + 1]! / 1000 - 2)))
    if (at !== start && positions.at(-1) !== at) positions.push(at)
  }
  return positions.find((t) => t > start) ?? positions[0]
}
export function phraseSummary(shape: Shape, indexes: number[]) {
  if (shape.mode === 'ensemble') {
    const touches = indexes.map((i) => phrasedTouch(shape, i))
    const chorus = shape.sections ? '，含段落变化' : '，无主副歌对照'
    return (
      '本段涉及 ' +
      indexes.length +
      ' 个音。力度变化 ' +
      touches.filter((t) => t.gain).length +
      ' 处，松键变化 ' +
      touches.filter((t) => t.lift).length +
      ' 处，踏板 ' +
      touches.filter((t) => t.tail).length +
      ' 处' +
      chorus +
      '。'
    )
  }
  if (shape.sections) {
    const section = shape.sections
    const count = indexes.filter((i) => section.chorus[i] === 1).length
    const changes = indexes.filter((i) => section.gains[i]).length
    return (
      '本段涉及 ' +
      indexes.length +
      ' 个音，含 ' +
      count +
      ' 个标记为副歌的音。共调整 ' +
      changes +
      ' 个音的力度。'
    )
  }
  if (shape.mode === 'phrasePedal') {
    const tails = indexes.map((i) => shape.tails?.[i] ?? 0).filter(Boolean)
    return (
      '本段涉及 ' +
      indexes.length +
      ' 个音，' +
      tails.length +
      ' 处保留踏板余响，最长 ' +
      Math.round(Math.max(0, ...tails) * 1000) +
      ' 毫秒。'
    )
  }
  if (shape.mode === 'articulation') {
    const deltas = indexes.map((i) => shape.plan[i * 4 + 3]!)
    return (
      '本段涉及 ' +
      indexes.length +
      ' 个音，提前松键 ' +
      deltas.filter((v) => v < 0).length +
      ' 处，延后松键 ' +
      deltas.filter((v) => v > 0).length +
      ' 处。'
    )
  }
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
  if (active.tracks && !active.tracks.has(track)) return
  if (!matched.has(track)) {
    const line = active.line
    matched.set(
      track,
      encoded(track).every((value, i) => value === line[i]),
    )
  }
  if (matched.get(track)) return active
}
