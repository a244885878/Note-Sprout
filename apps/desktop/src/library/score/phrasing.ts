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
  restrike?: {
    touch: number
    quick: number
    softer: number
    separation: number
    contrastDb: number
    release?: { duration: number; dropDb: number }
  }
}

const unit = (v: number) => Math.min(1, Math.max(0, v))

// 谱面用毫秒，播放用秒。保留到微秒，避免相同的 25 毫秒休止
// 随整句在时间轴上的位置改变而忽长忽短。
export function noteGap(left: DemoEvent, right: DemoEvent) {
  return Math.round((right.start - left.start - left.seconds) * 1e6) / 1e6
}

// 同键之间的清辅音可能早于谱面交界。只认连续变弱的末尾，末尾重新
// 开口、短暂的颤动和低精度曲线都不据此抬指。
function quietTail({ levels, step }: Expression) {
  let last = levels.length
  while (last && levels[last - 1]! < 0.72) last--
  const duration = (levels.length - last) * step
  const width = Math.round(0.04 / step)
  if (duration < 0.06 || duration >= 0.23 || last < width) return
  function power(from: number, to: number) {
    let sum = 0
    for (let i = from; i < to; i++) sum += levels[i]! ** 2
    return sum / (to - from)
  }
  const vowel = power(last - width, last)
  if (vowel <= 0.66 ** 2) return
  const dropDb = 10 * Math.log10(vowel / power(last, levels.length))
  if (dropDb > 4) return { duration, dropDb }
}

// 由这一对音决定触键深浅，不依赖播放器上一次实际播过哪个音。
function restrike(prev: DemoEvent, note: DemoEvent): DemoEvent['restrike'] {
  if (
    prev.midi !== note.midi ||
    noteGap(prev, note) >= 0.025 ||
    prev.seconds < 0.12 ||
    note.seconds < 0.11 ||
    prev.expression?.backingDb === undefined ||
    note.expression?.backingDb === undefined ||
    prev.expression.step > 0.02 ||
    note.expression.step > 0.02
  )
    return
  const release = quietTail(prev.expression)
  const linked =
    unit(1 - (prev.expression.pianoDipDb ?? 6) / 6) * (1 - unit((release?.dropDb ?? 0) / 11))
  const lighter = unit(0.5 + (prev.velocity - note.velocity) / 28)
  const touch = (0.3 + 0.7 * lighter) * (0.8 + 0.2 * linked)
  const quick = unit((0.3 - prev.seconds) / 0.1) * (1 - linked)
  // 同键由重到轻时让前后两次击弦共享力度差。确实收过声的字头
  // 可以直接落键，不需要再用连唱时较缓的起音。
  const softer = unit((prev.velocity - note.velocity - 8) / 16)
  const separation = unit(((prev.expression.pianoDipDb ?? 0) - 3) / 5)
  // 慢句同键连击的中间音容易被两边的余响压平。按原有的重轻方向
  // 补一点对比，快句已有分组力度，长音则靠琴弦自身衰减。
  const amount = unit(Math.min((note.seconds - 0.23) / 0.1, (0.55 - note.seconds) / 0.1))
  const contrastDb = amount * Math.max(-0.6, Math.min(0.6, (note.velocity - prev.velocity) * 0.09))
  return { touch, quick, softer, separation, contrastDb, release }
}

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
      const gap = noteGap(left, right)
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
      if (prev) {
        const contact = restrike(prev, note)
        if (contact) note.restrike = contact
      }
      if (
        prev &&
        dip !== undefined &&
        dip < 5 &&
        prev.expression?.backingDb !== undefined &&
        note.expression?.backingDb !== undefined &&
        noteGap(prev, note) < 0.025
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
