import { noteGap, type DemoEvent } from '../../../src/library/score/phrasing'
import { demoBackingGain } from '../../host/bridge'
import { shapePhrases } from '../phrase/phraseDynamics'

// 分开累计左右声道，避免宽声像的伴奏相互抵消。
function power(pcm: DataView, from: number, end: number) {
  let energy = 0
  for (let i = from * 4; i < end * 4; i += 2) {
    const sample = pcm.getInt16(i, true) / 32768
    energy += sample * sample
  }
  return energy
}

// 相邻音的乐句窗口大量重合。预排时每 128 帧记一次累计功率，端点仍精确到单帧。
// 六分钟的临时表不足 0.5 MiB，预排结束后即可释放。
function indexPower(pcm: DataView) {
  const stride = 128
  const sums = new Float64Array(1 + Math.floor(pcm.byteLength / (stride * 4)))
  for (let i = 1; i < sums.length; i++)
    sums[i] = sums[i - 1]! + power(pcm, (i - 1) * stride, i * stride)
  function sum(frame: number) {
    const k = Math.floor(frame / stride)
    return sums[k]! + power(pcm, k * stride, frame)
  }
  return { byteLength: pcm.byteLength, sum }
}

type Source = DataView | ReturnType<typeof indexPower>
export function windowLevel(pcm: Source, from: number, until: number) {
  const first = Math.max(0, from)
  const end = Math.min(Math.floor(pcm.byteLength / 4), until)
  if (end <= first) return
  const energy = 'sum' in pcm ? pcm.sum(end) - pcm.sum(first) : power(pcm, first, end)
  return 10 * Math.log10(Math.max(1e-10, energy / (2 * (end - first))))
}

// 在原始时间线上取约 250 毫秒内的伴奏响度，不随播放速度或恢复位置改变。
export function backingLevel(note: DemoEvent, pcm?: Source) {
  if (pcm) {
    const at = Math.round(note.start * 22050)
    const db = windowLevel(pcm, at - 1102, at + 4410)
    if (db !== undefined) return db
  }
  // 只有媒体流时使用原谱中偏重人声频段的测量值。
  return note.expression?.backingDb === undefined ? -20 : note.expression.backingDb + 8
}

// 目标是总音量之前的主奏均方根。伴奏每增 1 dB，主奏跟随约 0.6 dB，
// 避免跟着每下鼓点抽动。保留原有轻重与连奏处理，不通过加大力度切换采样档。
export function leadTarget(backingDb: number, velocity: number) {
  const level = Math.min(-15.5, Math.max(-27, -20 + (backingDb + 18) * 0.6))
  // 轻触仍要听得见，强触保留更多力度变化。
  const dynamic = (velocity / 70) ** (velocity < 70 ? 0.45 : 0.8)
  return Math.min(0.18, 10 ** (level / 20) * dynamic)
}

const maxReduction = 4.2

// 先按一小句的伴奏确定主奏位置，再用原唱的字头作轻重。只看当前音附近
// 的鼓点，连唱中较轻的字反而会比重音响。无分轨时沿用谱内的长窗测量。
export function phraseTarget(
  track: readonly DemoEvent[],
  index: number,
  head: number,
  pcm?: Source,
) {
  const note = track[index]!
  const curve = note.expression
  if (curve?.backingDb === undefined || !curve.brightness) return
  // 换气时乐队仍在演奏，伴奏测量窗可以延续到 200 ms。这里只借用时间范围，
  // 不把下一句的力度和重音带进来。
  const joined = (left: DemoEvent | undefined, right: DemoEvent | undefined) =>
    left?.expression?.backingDb !== undefined &&
    right?.expression?.backingDb !== undefined &&
    noteGap(left, right) <= 0.2
  if (!joined(track[index - 1], note) && !joined(note, track[index + 1])) return
  let bed = curve.backingDb + 8
  if (pcm) {
    let left = index,
      right = index
    while (track[left]!.start > note.start - 0.7 && joined(track[left - 1], track[left])) --left
    while (
      track[right]!.start + track[right]!.seconds < note.start + 0.9 &&
      joined(track[right], track[right + 1])
    )
      ++right
    const begin = Math.max(note.start - 0.7, track[left]!.start - 0.05)
    const end = Math.min(
      note.start + 0.9,
      track[right]!.start + Math.max(0.2, track[right]!.seconds),
    )
    bed = windowLevel(pcm, Math.round(begin * 22050), Math.round(end * 22050)) ?? bed
  }
  const local = leadTarget(head, 70)
  const change = 20 * Math.log10(Math.min(0.145, leadTarget(bed, 70)) / local)
  // 伴奏短暂抽空时保留同一句的力度，留约 2 dB 空间给局部重音。
  const room = Math.max(-3, Math.min(7.5, change))
  const accent = 0.14 * (note.velocity - 70) + 0.7 * (curve.pianoAccentDb ?? 0)
  const emphasis = Math.max(-3.9, Math.min(3.5, accent))
  return local * 10 ** (Math.max(-maxReduction, room + emphasis) / 20)
}

// 要有两个相隔至少约 30 毫秒的窗口都强才算遮蔽。中间跳过一窗，
// 避免刚好落在分界上的单次鼓点同时抬高两窗。
// 在准备播放时做一次，续播和变速沿用原时间线，伴奏本身不改音量。
function sustainedBed(note: DemoEvent, pcm: Source, seconds = note.seconds) {
  const count = Math.min(6, Math.floor(seconds / 0.03))
  const at = (i: number) => Math.round((note.start + (seconds * i) / count) * 22050)
  let earlier = -100,
    previous = -100,
    confirmed = -100
  for (let i = 0; i < count; i++) {
    const db = windowLevel(pcm, at(i), at(i + 1)) ?? -100
    confirmed = Math.max(confirmed, Math.min(earlier, db))
    earlier = previous
    previous = db
  }
  return confirmed + 20 * Math.log10(demoBackingGain)
}

export function prepareMix(track: readonly DemoEvent[], samples?: DataView) {
  if (!samples || track.length < 2) return
  const margin = 6.5
  const trim = 20 * Math.log10(demoBackingGain)
  const boost = new Float64Array(track.length)
  const targets = new Float64Array(track.length)
  const floor = new Float64Array(track.length)
  const pressure = new Float64Array(track.length).fill(-100)
  const bedLevel = new Float64Array(track.length)
  let masked = false
  const measured = (n: DemoEvent) =>
    n.expression?.backingDb !== undefined && !!n.expression.brightness && n.expression.step <= 0.02
  if (!track.some(measured)) return
  // 曲谱稀疏时，直接测量需要的窗口比扫描整曲更省。
  const pcm = track.length * 22050 * 4 > samples.byteLength ? indexPower(samples) : samples
  for (const [i, n] of track.entries()) {
    if (!measured(n)) continue
    const head = backingLevel(n, pcm)
    bedLevel[i] = head
    const target = phraseTarget(track, i, head, pcm)
    if (!target) continue
    targets[i] = target
    // 收弱时给长音的自然衰减留出余量。字头和整音分别听得见才允许再轻。
    const start = Math.round(n.start * 22050)
    const end = Math.round((n.start + n.seconds) * 22050)
    const attack = windowLevel(pcm, start + 221, Math.min(end, start + 3087)) ?? head
    const whole = windowLevel(pcm, start, end) ?? head
    const decay = Math.max(0, Math.min(2.7, (n.seconds - 0.35) / 0.175))
    // 短音的字头和整音大多重合，少预留最多 0.6 dB 的长音衰减余量。
    const short = Math.max(0, Math.min(1, (0.35 - n.seconds) / 0.175))
    floor[i] = Math.max(whole + decay, attack - 0.4) + trim - 5.5 - 0.6 * short
    if (n.seconds < 0.1) continue
    // 长音的后半段很安静时，整音可能漏掉开头持续一百多毫秒的遮蔽。
    // 同样要求两窗确认，短窗的阈值再提高 0.5 dB。
    const bed = Math.max(
      sustainedBed(n, pcm),
      n.seconds > 0.18 ? sustainedBed(n, pcm, 0.18) - 0.5 : -100,
    )
    // 只有持续的伴奏和字头或整音都接近遮蔽时，才给整句留出支撑。
    // 多留 0.4 dB 给连奏切入，单次鼓点不会托起前后整句。
    pressure[i] = Math.min(floor[i]! + 0.4, bed - 5.5)
    const db = 20 * Math.log10(target)
    const shortfall = bed - db - margin
    if (shortfall <= 0) continue
    // 持续的底声确认后，再复查字头和整音。拨弦、击弦的长音会继续自然衰减。
    // 额外补偿从零连续增加，保留孤立鼓点和短音原有的轻重。
    const reserve = Math.max(whole + 1.5 * decay, attack - 0.4) + trim - db - 7.4
    boost[i] = Math.min(2.25, Math.max(shortfall * 0.6, Math.min(shortfall * 2, reserve)))
    masked = true
  }
  // 向两侧逐步回落，避免独自抬高弱音而变成重音。遇到休止、气口或改谱即停。
  for (const direction of [1, -1]) {
    for (let k = 1; k < track.length; k++) {
      const i = direction > 0 ? k : track.length - 1 - k
      const j = i - direction
      if (!boost[j]) continue
      const left = track[Math.min(i, j)]!,
        right = track[Math.max(i, j)]!
      const gap = noteGap(left, right)
      if (
        gap > 0.065 ||
        !measured(left) ||
        !measured(right) ||
        (left.expression?.pianoDipDb ?? 0) > 6
      )
        continue
      const step = Math.max(0.22, Math.min(0.48, 0.65 * (left.seconds + right.seconds)))
      boost[i] = Math.max(boost[i]!, boost[j]! - step - 3 * Math.max(0, gap))
    }
  }
  const shaped = shapePhrases(track, targets, floor, boost, { pressure, bed: bedLevel })
  if (masked || shaped) return { track, boost }
}
