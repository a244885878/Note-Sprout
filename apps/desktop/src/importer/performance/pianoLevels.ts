import { demoTrack, type Phrasing } from '../../library/score/phrasing'
import { createPlayer } from '../../piano/sound/sound'
import { prepareGrand, usesGrand } from '../../piano/sound/grand'
import { measurePower, stroke, type Stroke } from './performanceDynamics'

// OfflineAudioContext 不能中途关闭。切曲时立刻结束等待，忽略后台返回的旧片段。
function renderBuffer(context: OfflineAudioContext, signal: AbortSignal) {
  signal.throwIfAborted()
  const audio = context.startRendering()
  return new Promise<AudioBuffer>((resolve, reject) => {
    const cancel = () => reject(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
    audio.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
  })
}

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
  backing?: DataView,
) {
  const track = demoTrack(notes, expression)
  const grand = usesGrand(track)
  // 若采样下载中断，不把另一台琴的响度补偿永久写进曲谱。
  if (grand && !(await prepareGrand(signal))) throw new Error('钢琴采样尚未就绪。')
  const rate = 22050
  // 每段只预滚两秒，独立渲染后仍按谱面顺序量取字头和相邻两段之间的气口。
  async function render({
    first,
    last,
    from,
    until,
  }: {
    first: number
    last: number
    from: number
    until: number
  }) {
    signal.throwIfAborted()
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
    const buffer = await renderBuffer(context, signal)
    signal.throwIfAborted()
    return () =>
      measure(
        first,
        last,
        from,
        buffer.getChannelData(0),
        buffer.getChannelData(1),
        (index) => masked?.(track[index]!.start) ?? 0,
      )
  }
  let limit = backing
    ? Math.min(4, Math.max(1, Math.floor((globalThis.navigator?.hardwareConcurrency ?? 2) / 2)))
    : 1
  for (let first = 0; first < track.length;) {
    const batch = []
    while (first < track.length && batch.length < limit) {
      const start = track[first]!.start
      const from = Math.max(0, start - 2)
      let last = first + 1
      while (last < track.length && track[last]!.start < start + 10) last++
      const until = track[last - 1]!.start + 0.15
      batch.push({ first, last, from, until })
      first = last
    }
    const done = await Promise.allSettled(batch.map(render))
    signal.throwIfAborted()
    for (const [i, result] of done.entries()) {
      if (result.status === 'fulfilled') {
        result.value()
        continue
      }
      // 设备可用的音频上下文可能少于核数预估。等同批任务释放资源后，
      // 仅串行重试缺失的片段一次，后续也不再并发。
      if (batch.length === 1) throw result.reason
      limit = 1
      const finish = await render(batch[i]!)
      signal.throwIfAborted()
      finish()
    }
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
        const sample = stroke(power, notes, i)
        sample.attack -= maskDb(i)
        if (i === last - 1) delete sample.dip
        strokes.push(sample)
      }
      // 预滚已包含上一个交界两侧。只取字尾，保留上一块测得的字头。
      if (first > 0) strokes[first - 1]!.dip = stroke(power, notes, first - 1).dip
    },
    backing,
  )
  return strokes
}
