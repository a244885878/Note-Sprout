import { demoTrack, type Phrasing } from '../library/phrasing'
import { createPlayer } from '../piano/sound'
import { prepareGrand, usesGrand } from '../piano/grand'
import { measurePower, stroke, type Stroke } from './performanceDynamics'

// 与示范使用同一台钢琴，分块预滚保留同键余响。测量后只留下电平，不保存琴声音频。
async function renderPiano(
  notes: Phrasing,
  expression: unknown,
  signal: AbortSignal,
  measure: (
    first: number,
    last: number,
    from: number,
    a: Float32Array,
    b: Float32Array,
    maskDb: (index: number) => number,
  ) => void,
  anchors?: Phrasing,
  backing?: DataView,
) {
  const track = demoTrack(notes, expression)
  const grand = usesGrand(track)
  // 若采样下载中断，不把另一台琴的响度补偿永久写进曲谱。
  if (grand && !(await prepareGrand(signal))) throw new Error('钢琴采样尚未就绪。')
  const rate = 22050
  for (let first = 0; first < track.length;) {
    signal.throwIfAborted()
    const start = track[first]!.start
    const from = Math.max(0, start - 2)
    let last = first + 1
    while (last < track.length && track[last]!.start < start + 10) last++
    let until = track[last - 1]!.start + 0.15
    // 末音落键可能提前，测量仍要覆盖移动前的完整字头。
    if (anchors) {
      const lastStart = anchors[last - 1]![0] / 1000
      until = Math.max(until, lastStart + 0.15)
    }
    const context = new OfflineAudioContext(2, Math.ceil((until - from) * rate), rate)
    const player = createPlayer('piano', context)
    // 只播放琴声，同时用与示范相同的伴奏窗口安排触键。为预滚和
    // 分块两端的乐句留出邻音，避免每十秒从头扫描整首伴奏。
    let begin = first,
      stop = last
    while (begin > 0 && track[begin - 1]!.start + track[begin - 1]!.seconds > from) begin--
    while (stop < track.length && track[stop]!.start < until) stop++
    const masked =
      grand && backing
        ? player.beginTake(track.slice(Math.max(0, begin - 3), stop + 3), backing)
        : undefined
    player.volume.value = 0.65
    player.setRecording(true, 0.65, grand)
    for (let i = begin; i < stop; i++) {
      const note = track[i]!
      player.playDemo(track, i, Math.max(0, note.start - from), Math.max(0, from - note.start))
    }
    const buffer = await context.startRendering()
    signal.throwIfAborted()
    const a = buffer.getChannelData(0),
      b = buffer.getChannelData(1)
    measure(first, last, from, a, b, (index) => masked?.(track[index]!.start) ?? 0)
    first = last
  }
}

// 导出给 v1 工具的电平窗口及计量单位保持不变。
export async function pianoLevels(notes: Phrasing, expression: unknown, signal: AbortSignal) {
  const levels: number[] = []
  await renderPiano(notes, expression, signal, (first, last, from, a, b) => {
    const rate = 22050
    for (let i = first; i < last; i++) {
      const [start, stop] = notes[i]!
      const begin = Math.round((start / 1000 - from + 0.015) * rate)
      const end = Math.round(
        (start / 1000 - from + Math.min(0.14, (stop - start) / 1000 - 0.005)) * rate,
      )
      let energy = 0
      for (let j = begin; j < end; j++) energy += ((a[j]! + b[j]!) / 2) ** 2
      levels.push(Math.round(1000 * Math.log10(1e-10 + energy / (end - begin))))
    }
  })
  return levels
}

export async function pianoStrokes(
  notes: Phrasing,
  expression: unknown,
  anchors: Phrasing,
  signal: AbortSignal,
  backing?: DataView,
) {
  const strokes: Stroke[] = []
  await renderPiano(
    notes,
    expression,
    signal,
    (first, last, from, a, b, maskDb) => {
      const power = measurePower(a.length, (i) => (a[i]! + b[i]!) / 2, Math.round(from * 1000))
      for (let i = first; i < last; i++) {
        const sample = stroke(power, anchors, i)
        sample.attack -= maskDb(i)
        if (i === last - 1) delete sample.dip
        strokes.push(sample)
      }
      // 预滚已包含上一个交界两侧。只取字尾，保留上一块测得的字头。
      if (first > 0) strokes[first - 1]!.dip = stroke(power, anchors, first - 1).dip
    },
    anchors,
    backing,
  )
  return strokes
}
