import type { BeatNote, Sequence } from './sequence'

function xmlError(): never {
  throw new Error('MusicXML 乐谱格式或音符时值有误，请重新导出。')
}
function child(node: Element, name: string) {
  return Array.from(node.children).find((item) => item.localName === name)
}
function numeric(node: Element, name: string, fallback?: number) {
  const raw = child(node, name)?.textContent?.trim()
  if (!raw && fallback !== undefined) return fallback
  if (!raw || !Number.isFinite(Number(raw))) xmlError()
  return Number(raw)
}
function readPitch(pitch: Element, transpose: number) {
  const step = child(pitch, 'step')?.textContent?.trim()
  if (step?.length !== 1) xmlError()
  const index = 'CDEFGAB'.indexOf(step)
  const natural = [0, 2, 4, 5, 7, 9, 11][index]
  if (natural === undefined) return xmlError()
  const midi =
    natural + 12 * (numeric(pitch, 'octave') + 1) + numeric(pitch, 'alter', 0) + transpose
  if (!Number.isInteger(midi) || midi < 0 || midi > 127)
    throw new Error('这份乐谱有超出 MIDI 音域的音或微分音，请先转换为十二平均律。')
  return midi
}
function tempo(node: Element) {
  const sound = node.localName === 'sound' ? node : child(node, 'sound')
  const value = sound?.getAttribute('tempo')
  if (value) return Number(value)
  const mark = node.querySelector('metronome')
  if (!mark || !child(mark, 'per-minute')) return
  const unit = child(mark, 'beat-unit')?.textContent?.trim()
  if (!unit) return
  const index = ['whole', 'half', 'quarter', 'eighth', '16th'].indexOf(unit)
  if (index < 0) return
  const dots = mark.querySelectorAll('beat-unit-dot').length
  return ((numeric(mark, 'per-minute') * 4) / 2 ** index) * (2 - 2 ** -dots)
}

function readPart(part: Element, name: string, score: Sequence) {
  let cursor = 0,
    divisions = 1,
    transpose = 0
  const notes: BeatNote[] = []
  const tied = new Map<string, BeatNote>()
  for (const measure of part.children) {
    if (measure.localName !== 'measure') continue
    const origin = cursor
    let end = origin,
      onset = origin
    for (const node of measure.children) {
      const kind = node.localName
      if (kind === 'attributes') {
        divisions = numeric(node, 'divisions', divisions)
        if (divisions <= 0) xmlError()
        const shift = child(node, 'transpose')
        if (shift) transpose = numeric(shift, 'chromatic') + 12 * numeric(shift, 'octave-change', 0)
      }
      if (kind === 'direction' || kind === 'sound') {
        const bpm = tempo(node)
        if (bpm !== undefined) {
          if (!Number.isFinite(bpm) || bpm < 1 || bpm > 1000) xmlError()
          const beat = Math.max(0, cursor + numeric(node, 'offset', 0) / divisions)
          score.tempos.push({ beat, bpm })
        }
      }
      if (!['backup', 'forward', 'note'].includes(kind) || child(node, 'grace')) continue
      const length = numeric(node, 'duration') / divisions
      if (length <= 0 || !Number.isFinite(length)) xmlError()
      if (kind === 'backup') {
        cursor = Math.max(origin, cursor - length)
        continue
      }
      if (!child(node, 'chord')) {
        onset = cursor
        cursor += length
      }
      end = Math.max(end, onset + length)
      const pitch = child(node, 'pitch')
      if (!pitch || kind !== 'note') continue
      const midi = readPitch(pitch, transpose)
      const key = midi + '/' + (child(node, 'voice')?.textContent ?? '')
      const ties = Array.from(node.children).filter((item) => item.localName === 'tie')
      const previous = ties.some((tie) => tie.getAttribute('type') === 'stop') && tied.get(key)
      const note = previous || { start: onset, midi, end: 0 }
      note.end = onset + length
      if (!previous) notes.push(note)
      if (ties.some((tie) => tie.getAttribute('type') === 'start')) tied.set(key, note)
      else tied.delete(key)
    }
    cursor = end
  }
  score.tracks.push({ name, notes })
}

export function readMusicXml(source: string): Sequence {
  // 常见制谱软件会附带外部 DTD 声明。解析前移除它，拒绝内部子集与实体。
  const xml = source.replace(/<!DOCTYPE\s+score-partwise\b[^<>[\]]*>/i, '')
  if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet|\0/i.test(xml))
    throw new Error('请导出不含实体、外部样式或自定义 DTD 的 MusicXML。')
  if ((xml.match(/</g)?.length ?? 0) > 240000)
    throw new Error('这份 MusicXML 太复杂，请只导出旋律声部。')
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.querySelector('parsererror')) xmlError()
  const root = doc.documentElement
  if (root.localName !== 'score-partwise')
    throw new Error('请选择按声部排列的未压缩 MusicXML 乐谱。')
  const score: Sequence = {
    tracks: [],
    tempos: [],
    title:
      root.querySelector('work-title')?.textContent?.trim() ||
      child(root, 'movement-title')?.textContent?.trim(),
    author: root.querySelector('creator[type="composer"]')?.textContent?.trim(),
  }
  const names = new Map<string, string>()
  for (const part of root.querySelectorAll('score-part'))
    names.set(part.id, child(part, 'part-name')?.textContent ?? '')
  for (const part of root.children) {
    if (part.localName === 'part') readPart(part, names.get(part.id) ?? '', score)
  }
  return score
}
