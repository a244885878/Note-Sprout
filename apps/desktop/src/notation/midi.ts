import type { BeatNote, Sequence } from './sequence'

function invalid(): never {
  throw new Error('MIDI 文件不完整或格式有误，请重新导出标准 MIDI。')
}

export function readMidi(input: ArrayBuffer): Sequence {
  const bytes = new Uint8Array(input)
  const view = new DataView(input)
  const sequence: Sequence = { tracks: [], tempos: [] }
  let cursor = 0
  let limit = bytes.length

  // 每条轨道只读到该区块的声明边界，长度字段不能跨到下一条轨道。
  function take(count: number) {
    if (cursor + count > limit) invalid()
    const start = cursor
    cursor += count
    return start
  }
  const byte = () => bytes[take(1)]!
  const word = () => view.getUint16(take(2))
  const dword = () => view.getUint32(take(4))
  function variable() {
    let value = 0
    for (let i = 0; i < 4; i++) {
      const digit = byte()
      value = value * 128 + (digit & 127)
      if (digit < 128) return value
    }
    return invalid()
  }

  if (dword() !== 0x4d546864) invalid() // MThd
  const header = dword()
  if (header < 6) invalid()
  const format = word(),
    count = word(),
    division = word()
  take(header - 6)
  if (!count || count > 256 || !division || (!format && count !== 1)) invalid()
  if (format > 1 || division >= 0x8000) throw new Error('请导出按拍计时的 MIDI 0 或 1 型文件。')

  const decoder = new TextDecoder()
  let events = 0
  for (let i = 0; i < count; i++) {
    if (dword() !== 0x4d54726b) invalid() // MTrk
    const size = dword()
    limit = cursor + size
    if (limit > bytes.length) invalid()

    let ticks = 0,
      running = 0,
      name = ''
    let section = ''
    let cue: { tick: number; tab: NonNullable<BeatNote['tab']> } | undefined
    const channels = new Map<number, BeatNote[]>()
    const active = new Map<number, BeatNote>()
    while (cursor < limit) {
      if (++events > 200000) throw new Error('这份 MIDI 事件太多，请只导出旋律轨。')
      ticks += variable()
      const beat = ticks / division
      const first = byte()
      if (first >= 128) running = first < 240 ? first : 0
      if (first === 255) {
        const kind = byte(),
          length = variable(),
          pos = take(length)
        if (kind === 47) {
          if (length || cursor !== limit) invalid()
          break
        }
        if (kind === 81) {
          if (length !== 3) invalid()
          const micros = bytes[pos]! * 65536 + view.getUint16(pos + 1)
          if (!micros) invalid()
          // 整数 BPM 存成整微秒后有舍入误差，避免小节首音提前落入上一小节。
          const bpm = 60000000 / micros
          const rounded = Math.round(bpm)
          sequence.tempos.push({
            beat,
            bpm: Math.round(60000000 / rounded) === micros ? rounded : bpm,
          })
        }
        if (kind === 3 || kind === 1 || kind === 6 || kind === 7) {
          const text = decoder.decode(bytes.subarray(pos, pos + Math.min(length, 200))).trim()
          if (kind === 3) name = text
          if (kind === 1 && text.startsWith('@T') && !sequence.title)
            sequence.title = text.slice(2).trim()
          if (kind === 6) section = text
          // 同一拍点的指法提示。TAB+ 标记同一次琶音里稍后响起的弦。
          if (kind === 7 && text.startsWith('TAB '))
            cue = { tick: ticks, tab: { section, fingering: text.slice(4).trim() } }
          if (kind === 7 && text === 'TAB+') cue = { tick: ticks, tab: '+' }
        }
        continue
      }
      if (first === 240 || first === 247) {
        take(variable())
        continue
      }
      if (!running) invalid()
      const channel = running & 15
      const kind = running >> 4
      const midi = first < 128 ? first : byte()
      const velocity = kind === 12 || kind === 13 ? 0 : byte()
      if (midi >= 128 || velocity >= 128) invalid()
      if (channel === 9 || (kind !== 8 && kind !== 9)) continue

      const key = channel * 128 + midi
      const previous = active.get(key)
      if (previous) {
        previous.end = beat
        active.delete(key)
      }
      if (kind === 9 && velocity) {
        const note: BeatNote = { midi, velocity, start: beat, end: beat }
        if (cue?.tick === ticks) note.tab = cue.tab
        active.set(key, note)
        if (!channels.has(channel)) channels.set(channel, [])
        channels.get(channel)!.push(note)
      }
    }
    for (const note of active.values()) note.end = ticks / division
    for (const notes of channels.values()) {
      sequence.tracks.push({ name, notes: notes.filter((note) => note.end > note.start) })
    }
    limit = bytes.length
  }
  return sequence
}
