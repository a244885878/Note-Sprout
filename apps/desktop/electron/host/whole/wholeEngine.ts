import { openAudio } from '../audio'
import { blockFrames, meter, rate } from '../meter'
import type { Side } from './wholeRequest'
import { validBlock } from './wholeRequest'

// 一个独立进程只负责一个版本。回跳时从曲首快速重放到目标帧，
// 保留跨块的采样相位、收音状态和踏板余响，不在段落接缝重敲。
export function offlineSide({ frames, notes }: Side) {
  let audio: ReturnType<typeof openAudio> | undefined
  let cursor = 0,
    next = 0
  const scratch = new Float32Array(4096)
  function reset() {
    audio?.close()
    audio = openAudio('offline')
    cursor = next = 0
  }
  function renderTo(end: number, target?: Float32Array) {
    if (!audio) throw new Error('未准备演奏轨')
    const first = cursor
    while (cursor < end) {
      // 仅在真实起音帧分配声部，块长及定位路径不会改变混音加法顺序。
      audio.poll()
      while (next < notes.length && Math.round(notes[next]!.at * rate) <= cursor) {
        const note = { ...notes[next]!, id: next + 1, manual: false }
        if (!audio.command({ type: 'strike', note })) throw new Error('演奏事件无效')
        next++
      }
      const onset = next < notes.length ? Math.round(notes[next]!.at * rate) : end
      const until = Math.min(end, cursor + 2048, onset)
      const data = target
        ? target.subarray(2 * (cursor - first), 2 * (until - first))
        : scratch.subarray(0, 2 * (until - cursor))
      audio.render(until - cursor, data)
      cursor = until
    }
    const stats = audio.poll()
    if (stats.dropped || stats.frames !== cursor || stats.started !== next)
      throw new Error('演奏事件未能对齐')
  }
  function scan() {
    reset()
    const levels = meter(frames)
    const buffer = new Float32Array(blockFrames * 2)
    while (cursor < frames) {
      const end = Math.min(cursor + blockFrames, frames)
      const data = buffer.subarray(0, 2 * (end - cursor))
      renderTo(end, data)
      levels.append(data)
    }
    const result = levels.finish()
    if (!Number.isFinite(result.level) || next !== notes.length) throw new Error('整曲无有效琴声')
    audio?.close()
    audio = undefined
    return result
  }
  function read(index: number) {
    if (!validBlock(index, frames)) throw new Error('音频位置越界')
    const start = index * blockFrames,
      end = Math.min(frames, start + blockFrames)
    if (!audio || start < cursor) reset()
    if (start > cursor) renderTo(start)
    const data = new Float32Array(2 * (end - start))
    renderTo(end, data)
    return data
  }
  return {
    scan,
    read,
    close() {
      audio?.close()
      audio = undefined
    },
  }
}
