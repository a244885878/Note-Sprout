import { openAudio } from './audio'
import type { Preview } from './previewRequest'

// 单次任务完成后由主进程关闭。按时间分块投递，不让长片段挤占固定声部。
export function render({ frames, notes, piano = 'original', recordings }: Preview) {
  const audio = openAudio('offline', recordings)
  try {
    if (!audio.setPiano(piano)) throw new Error('钢琴版本无效')
    const pcm = new Float32Array(2 * frames)
    let next = 0
    for (let start = 0; start < frames; start += 2048) {
      const end = Math.min(frames, start + 2048)
      audio.poll()
      while (next < notes.length && Math.round(notes[next]!.at * 48000) < end) {
        const note = { ...notes[next]!, id: next + 1, manual: false }
        if (note.recording !== undefined) note.tone = 'sample-' + note.recording
        if (!audio.command({ type: 'strike', note })) throw new Error('无法安排琴声')
        next++
      }
      pcm.set(audio.render(end - start), 2 * start)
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
