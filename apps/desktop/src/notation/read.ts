import { readMidi } from './midi'
import { readMusicXml } from './musicXml'
import { toSeconds } from './sequence'

export async function readNotation(file: File) {
  return toSeconds(await readSequence(file))
}

export async function readSequence(file: File) {
  if (!file.size || file.size > 4 * 1024 * 1024) throw new Error('请选择非空且不超过 4 MB 的乐谱。')
  if (/\.(mid|midi|kar)$/i.test(file.name)) return readMidi(await file.arrayBuffer())
  if (/\.(musicxml|xml)$/i.test(file.name)) {
    let xml: string
    try {
      xml = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    } catch {
      throw new Error('请重新导出 UTF-8 编码的 MusicXML。')
    }
    return readMusicXml(xml)
  }
  throw new Error('请选择 MIDI 或未压缩的 MusicXML 乐谱。')
}
