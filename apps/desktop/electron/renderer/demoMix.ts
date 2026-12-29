import { noteGap, type DemoEvent } from '../../src/library/phrasing'

// 分开累计左右声道，避免宽声像的伴奏相互抵消。仅在排入播放队列时测量。
export function windowLevel(pcm: DataView, from: number, until: number) {
  const first = Math.max(0, from)
  const end = Math.min(Math.floor(pcm.byteLength / 4), until)
  let energy = 0
  for (let i = first * 4; i < end * 4; i += 2) {
    const sample = pcm.getInt16(i, true) / 32768
    energy += sample * sample
  }
  if (end > first) return 10 * Math.log10(Math.max(1e-10, energy / (2 * (end - first))))
}

// 在原始时间线上取约 250 毫秒内的伴奏响度，不随播放速度或恢复位置改变。
export function backingLevel(note: DemoEvent, pcm?: DataView) {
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

// 先按一小句的伴奏确定主奏位置，再用原唱的字头作轻重。只看当前音附近
// 的鼓点，连唱中较轻的字反而会比重音响。无分轨时沿用谱内的长窗测量。
export function phraseTarget(
  track: readonly DemoEvent[],
  index: number,
  head: number,
  pcm?: DataView,
) {
  const note = track[index]!
  const curve = note.expression
  if (curve?.backingDb === undefined || !curve.brightness) return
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
  return local * 10 ** (Math.max(-4.2, room + emphasis) / 20)
}
