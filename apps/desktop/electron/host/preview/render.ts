import { openAudio } from '../audio'
import type { Preview } from './previewRequest'

// 单次任务完成后由主进程关闭。按时间分块投递，不让长片段挤占固定声部。
export function render({ frames, notes, piano = 'original', recordings, keyUp }: Preview) {
  const audio = openAudio(
    'offline',
    keyUp ? undefined : recordings,
    new Set(notes.map((n) => n.tone)),
  )
  try {
    if (!audio.setPiano(piano)) throw new Error('钢琴版本无效')
    if (keyUp && recordings) {
      audio.updateBank({ type: 'begin', token: 1 })
      for (const sample of recordings)
        if (!audio.updateBank({ type: 'sample', token: 1, value: { ...sample, layer: 1 } }))
          throw new Error('松键录音损坏')
      if (!audio.updateBank({ type: 'apply', token: 1, mode: 'keyUp' }))
        throw new Error('无法载入松键录音')
    }
    const pcm = new Float32Array(2 * frames)
    let next = 0
    for (let start = 0; start < frames; start += 2048) {
      const end = Math.min(frames, start + 2048)
      audio.poll()
      while (next < notes.length && Math.round(notes[next]!.at * 48000) < end) {
        const note = { ...notes[next]!, id: next + 1, manual: false }
        if (!keyUp && note.recording !== undefined) note.tone = 'sample-' + note.recording
        if (!audio.command({ type: 'strike', note })) throw new Error('无法安排琴声')
        next++
      }
      audio.render(end - start, pcm.subarray(2 * start, 2 * end))
    }
    const stats = audio.poll()
    if (stats.started !== notes.length || stats.dropped) throw new Error('试听片段存在漏音')
    return pcm
  } finally {
    audio.close()
  }
}

process.parentPort?.once('message', ({ data }) => {
  try {
    process.parentPort.postMessage(render(data))
  } catch {
    process.parentPort.postMessage(null)
  }
})
