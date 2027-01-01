import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkRecording } from '../../../../../electron/renderer/transcription/engine/input.ts'
import { recording } from './measurement.ts'
import { gather } from '../../../../../electron/renderer/transcription/engine/evidence/blend.ts'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe.ts'
import { evaluate, type Trial } from '../experiment.ts'
import { onsetOnly, pitchGivenIntervals, proposalAccess } from './parts.ts'
import { pairAccess } from './pairAccess.ts'
import { crossBoundaries } from './crossed.ts'
import { paths } from './sources.ts'
import { withoutSimilarity } from './isolated.ts'

function run(folder: string) {
  const r = recording(folder)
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
      rapidOpportunities: pairAccess(
        reference,
        controls.paired,
        sections.filter((s) => s.kind === 'fast'),
        proposals,
      ),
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
