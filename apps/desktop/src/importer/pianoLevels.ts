import { demoTrack, type Phrasing } from '../library/phrasing'
import { createPlayer } from '../piano/sound'

// 仅在用户下载任务时离线测量。与网页默认钢琴共享采样、踏板、混响、压缩器和前一键余响。
// 分块预滚限制峰值内存，保留同键余响。任务只记录每个字头的相对电平，不写出琴声音频。
export async function pianoLevels(notes: Phrasing, expression: unknown, signal: AbortSignal) {
  const track = demoTrack(notes, expression)
  const levels: number[] = []
  const rate = 22050
  for (let first = 0; first < track.length;) {
    signal.throwIfAborted()
    const start = track[first]!.start
    const from = Math.max(0, start - 2)
    let last = first + 1
    while (last < track.length && track[last]!.start < start + 10) last++
    const until = track[last - 1]!.start + 0.15
    const context = new OfflineAudioContext(2, Math.ceil((until - from) * rate), rate)
    const player = createPlayer('piano', context)
    player.volume.value = 0.65
    player.setRecording(true, 0.65)
    for (let i = 0; i < track.length; i++) {
      const note = track[i]!
      if (note.start >= until) break
      if (note.start + note.seconds <= from) continue
      player.playDemo(track, i, Math.max(0, note.start - from), Math.max(0, from - note.start))
    }
    const buffer = await context.startRendering()
    signal.throwIfAborted()
    const a = buffer.getChannelData(0),
      b = buffer.getChannelData(1)
    for (let i = first; i < last; i++) {
      const note = track[i]!
      const begin = Math.round((note.start - from + 0.015) * rate)
      const end = Math.round((note.start - from + Math.min(0.14, note.seconds - 0.005)) * rate)
      let energy = 0
      for (let j = begin; j < end; j++) energy += ((a[j]! + b[j]!) / 2) ** 2
      levels.push(Math.round(1000 * Math.log10(1e-10 + energy / (end - begin))))
    }
    first = last
  }
  return levels
}
