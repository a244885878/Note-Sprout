// 两种乐谱先统一到四分音符拍数，再通过全曲速度表换算成秒。
export type BeatNote = {
  midi: number
  start: number
  end: number
  velocity?: number
  tab?: { section: string; fingering: string } | '+'
}
export type Track = { name: string; notes: BeatNote[] }
export type Sequence = {
  tracks: Track[]
  tempos: { beat: number; bpm: number }[]
  title?: string
  author?: string
}

// 优先作者标明的旋律轨。无标记时偏向单音起拍多的中高音轨，降低低音伴奏权重。
function rank({ notes, name }: Track) {
  let onsets = 0,
    pitch = 0
  for (const [i, note] of notes.entries()) {
    if (note.start !== notes[i - 1]?.start) onsets++
    pitch += note.midi
  }
  const melody = /melody|lead|vocal|主旋律|人声|主唱/i.test(name)
  return (
    (melody ? 1e6 : 0) +
    Math.sqrt(onsets) * (onsets / notes.length) * (pitch / notes.length < 52 ? 0.3 : 1)
  )
}

export function toSeconds({ tracks, tempos, title, author }: Sequence) {
  let chosen: Track | undefined
  let best = -1
  for (const track of tracks) {
    if (!track.notes.length) continue
    track.notes.sort((a, b) => a.start - b.start || b.midi - a.midi)
    const value = rank(track)
    if (value > best) {
      chosen = track
      best = value
    }
  }
  if (!chosen) throw new Error('没有找到可弹奏的旋律轨，请检查乐谱是否只有打击乐或休止符。')

  const segments = [{ beat: 0, bpm: 120, time: 0 }]
  for (const { beat, bpm } of tempos.sort((a, b) => a.beat - b.beat)) {
    const prev = segments.at(-1)!
    const time = prev.time + ((beat - prev.beat) * 60) / prev.bpm
    if (beat === prev.beat) prev.bpm = bpm
    else segments.push({ beat, bpm, time })
  }
  function seconds(beat: number) {
    let start = 0,
      end = segments.length
    while (start + 1 < end) {
      const middle = (start + end) >>> 1
      if (segments[middle]!.beat <= beat) start = middle
      else end = middle
    }
    const point = segments[start]!
    return point.time + ((beat - point.beat) * 60) / point.bpm
  }
  let duration = 0
  const notes = chosen.notes.map((note) => {
    const end = seconds(note.end)
    duration = Math.max(duration, end)
    return { ...note, start: seconds(note.start), end }
  })
  if (!Number.isFinite(duration) || duration <= 0 || duration > 3600)
    throw new Error('乐谱时长异常或超过 60 分钟，请先分段。')
  return { notes, bpm: Math.round(segments[0]!.bpm), duration, title, author }
}
