import { readBacking } from '../../../src/band/recording/recordingPcm'
import { buildSong, type Definition } from '../../../src/importer/files/definition'
import { fileKey } from '../../../src/importer/files/fileKey'
import { maxAudioSeconds } from '../../../src/transcribe/pipeline/audio'

// 本机对照用的文件组合，原谱和选定的去人声 PCM 分开保存，不读取原唱。
// 支持转谱工具导出的谱，以及保留精确逐音时间的自动谱数据。
export async function readPair(file: File, wav: File, signal: AbortSignal) {
  if (!file.size || file.size > 4 * 1024 * 1024) throw new Error('请选择 4 MB 以内的音芽曲谱。')
  if (wav.size > 44 + maxAudioSeconds * 22050 * 4 || !(await readBacking(wav)))
    throw new Error('请选择 6 分钟以内的音芽伴奏 WAV（22.05 kHz、双声道、16 位 PCM）。')
  signal.throwIfAborted()
  let source
  try {
    source = JSON.parse(await file.text())
  } catch {
    throw new Error('JSON 格式有误，请检查曲谱。')
  }
  if (!source || typeof source !== 'object' || Array.isArray(source))
    throw new Error('请选择音芽 JSON 曲谱。')
  const title =
    typeof source.title === 'string'
      ? source.title.trim()
      : file.name.replace(/(?:\.notes)?\.json$/i, '').slice(0, 30)
  const author = typeof source.author === 'string' ? source.author.trim() : '作者未知'
  const data: Definition = {
    format: 'JSON',
    title,
    author,
    backing: true,
    sheet: { ...source, title, author },
  }
  const preview = buildSong(data)
  signal.throwIfAborted()
  const key = await fileKey(new Blob([file, wav]), signal)
  return { data, preview, file, backing: wav, fileKey: key, original: false, paired: true }
}
