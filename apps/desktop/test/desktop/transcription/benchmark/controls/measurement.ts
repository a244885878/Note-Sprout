import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  type Channel,
  type Recording,
  type Source,
} from '../../../../../electron/renderer/transcription/engine/input.ts'
// 一个目录对应一次已经锁定的全曲观测。命令行只输出匿名汇总，
// 用户文件和标注都不得作为应用资源或自动化测试夹具发布。
function lane<S extends Source>(folder: string, kind: S): Channel<S> {
  const bytes = (key: string) =>
    Uint8Array.from(readFileSync(join(folder, kind + '.' + key))).buffer
  return {
    kind,
    origin: 0,
    rate: 22050,
    frames: {
      pcm: new Int16Array(bytes('pcm')),
      swift: new Float32Array(bytes('swift')),
      world: new Int32Array(bytes('world')),
      syllables: new Float32Array(bytes('syllables')),
      polyphony: new Uint8Array(bytes('polyphony')),
      articulation: new Uint8Array(bytes('articulation')),
      changes: new Uint8Array(bytes('changes')),
    },
  }
}

export function recording(folder: string): Recording {
  return { mix: lane(folder, 'mix'), vocal: lane(folder, 'vocal') }
}
