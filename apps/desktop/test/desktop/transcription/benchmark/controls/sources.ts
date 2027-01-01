import {
  checkRecording,
  keys,
  lowestKey,
  tick,
  type Recording,
  type Source,
} from '../../../../../electron/renderer/transcription/engine/input.ts'
import { decode } from '../../../../../electron/renderer/transcription/engine/decoder/path.ts'
import {
  gather,
  type Evidence,
} from '../../../../../electron/renderer/transcription/engine/evidence/blend.ts'
import type { Note } from '../alignment.ts'

// 单路必须从可用的音源独立预测，不能将一条声源的测量伪装成两份。
// 只用混音时也从主通道解释。关掉的辅助通道保持原来时钟，全部测量置空。
// 这些组合仅给对照程序使用，不允许通过双路验收。
export function isolate(input: Recording, source: Source): Recording {
  checkRecording(input)
  const f = input[source].frames
  return {
    vocal: { ...input[source], kind: 'vocal' },
    mix: {
      kind: 'mix',
      rate: input[source].rate,
      origin: input[source].origin,
      frames: {
        pcm: new Int16Array(f.pcm.length),
        world: new Int32Array(f.world.length),
        swift: new Float32Array(f.swift.length),
        polyphony: new Uint8Array(f.polyphony.length),
        syllables: new Float32Array(f.syllables.length),
        changes: new Uint8Array(f.changes.length),
        articulation: new Uint8Array(f.articulation.length),
      },
    },
  }
}

// 对照下限，保留同一批帧收益，独立选发声或休止。相邻同键合并。
// 此处同时移除了转换和时长代价，因此不能据差值估算单一组件的贡献。
export function localChoice(scores: Float32Array, duration: number): Note[] {
  if (
    !Number.isSafeInteger(duration) ||
    duration <= 0 ||
    scores.length !== Math.ceil(duration / tick) * keys
  )
    throw new Error('帧收益与录音时长不一致')
  const notes: Note[] = []
  for (let i = 0; i < scores.length / keys; i++) {
    let value = 0,
      key = -1
    for (let k = 0; k < keys; k++) {
      const v = scores[i * keys + k]!
      if (!Number.isFinite(v)) throw new Error('帧收益无效')
      if (v > value) {
        value = v
        key = k + lowestKey
      }
    }
    if (key < 0) continue
    const at = i * tick,
      end = Math.min(duration, at + tick)
    const prev = notes.at(-1)
    if (prev && prev[2] === key && prev[1] === at) notes[notes.length - 1] = [prev[0], end, key]
    else notes.push([at, end, key])
  }
  return notes
}

export function decision(e: Evidence, duration: number): Note[] {
  return decode(e, duration).map((n) => [
    n.start.at * tick,
    Math.min(n.end * tick, duration),
    n.key,
  ])
}

export function paths(recording: Recording, withoutSimilarity: typeof gather) {
  const duration = checkRecording(recording)
  const ordinary = gather(recording, duration)
  const isolated = (s: Source) => decision(gather(isolate(recording, s), duration), duration)
  const single = withoutSimilarity(recording, duration)
  if (single.matches.weight.some(Boolean) || single.matches.target.some((t) => t !== -1))
    throw new Error('相似乐句未禁用')
  return {
    paired: decision(ordinary, duration),
    local: localChoice(ordinary.scores, duration),
    unrelated: decision(single, duration),
    vocal: isolated('vocal'),
    mix: isolated('mix'),
  }
}
