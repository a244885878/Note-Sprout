import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  checkRecording,
  type Channel,
  type Recording,
  type Source,
} from '../../../../../electron/renderer/transcription/engine/input.ts'
import { gather } from '../../../../../electron/renderer/transcription/engine/evidence/blend.ts'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe.ts'
import { evaluate, type Trial } from '../experiment.ts'
import { onsetOnly, pitchGivenIntervals, proposalAccess } from './parts.ts'
import { crossBoundaries } from './crossed.ts'
import { paths } from './sources.ts'
import { withoutSimilarity } from './isolated.ts'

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

function run(folder: string) {
  const r: Recording = { mix: lane(folder, 'mix'), vocal: lane(folder, 'vocal') }
  const duration = checkRecording(r)
  const { reference, sections, tracks } = JSON.parse(
    readFileSync(join(folder, 'trial.json'), 'utf8'),
  ) as Trial
  if (!sections.length || sections.some((s) => s.end > duration)) throw new Error('选段不完整')
  const controls = paths(r, withoutSimilarity)
  if (!tracks || Object.keys(tracks).some((k) => Object.hasOwn(controls, k)))
    throw new Error('对照重名')
  const output = transcribe(r)
  if (
    !output.verified ||
    JSON.stringify(output.notes.map((n) => n.slice(0, 3))) !== JSON.stringify(controls.paired)
  )
    throw new Error('完整对照未通过校验')
  const { proposals, matches } = gather(r, duration)
  const trial = { reference, sections, tracks: { ...tracks, ...controls } }
  const crossed = Object.fromEntries(
    Object.entries(trial.tracks).map(([name, track]) => [
      name,
      {
        all: crossBoundaries(reference, track, trial.tracks, sections),
        fast: crossBoundaries(
          reference,
          track,
          trial.tracks,
          sections.filter((s) => s.kind === 'fast'),
        ),
      },
    ]),
  )
  const extra = Object.fromEntries(
    Object.entries(trial.tracks).map(([key, track]) => [
      key,
      {
        timing: onsetOnly(reference, track, sections),
        pitch: pitchGivenIntervals(reference, track, sections),
      },
    ]),
  )
  return {
    trial,
    diagnosis: {
      extra,
      crossed,
      opportunities: proposalAccess(reference, controls.paired, sections, proposals),
      similarFrames: matches.weight.reduce((count, v) => count + Number(v > 0), 0),
    },
  }
}

try {
  const results = process.argv.slice(2).map(run)
  const rows = evaluate(results.map((r) => r.trial))
  process.stdout.write(JSON.stringify({ rows, diagnosis: results.map((r) => r.diagnosis) }) + '\n')
} catch {
  console.error('离线对照不完整，请检查录音测量、标注、版本和分组。')
  process.exitCode = 1
}
