import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkRecording } from '../../../../../../electron/renderer/transcription/engine/input.ts'
import { compare, summarize } from '../../alignment.ts'
import { evaluate, type Trial } from '../../experiment.ts'
import { diagnose } from '../../diagnosis/paired.ts'
import { checkDistinct, recording } from '../measurement.ts'
import { matrix } from './matrix.ts'
import { pitchCheck } from './pitch.ts'

function experiment(dir: string, singleSources: boolean) {
  const original = join(dir, 'original')
  const slow = join(dir, 'slow')
  const script = fileURLToPath(
    new URL('../../../../../../../../tools/transcription/controls/rate.py', import.meta.url),
  )
  execFileSync('python3', ['-B', script, original, slow, '--verify'], {
    stdio: 'pipe',
    windowsHide: true,
  })
  const input = recording(original)
  const duration = checkRecording(input)
  const stretched = recording(slow)
  const { tracks, checks } = matrix(input, stretched, singleSources)
  const { reference, sections } = JSON.parse(readFileSync(join(dir, 'trial.json'), 'utf8')) as Trial
  if (
    !sections.some((s) => s.kind === 'fast') ||
    sections.some((s) => s.end > duration) ||
    reference.some(([, end]) => end > duration)
  )
    throw new Error('需要录音范围内的参照和密集片段')
  const dense = sections.filter((s) => s.kind === 'fast')
  const observe = (windows: Trial['sections']) =>
    pitchCheck(input.vocal.frames, stretched.vocal.frames, reference, windows)
  const pitches = {
    trusted: observe(dense),
    all: observe(dense.map((s) => ({ ...s, ignore: [] }))),
  }
  return { trial: { reference, sections, tracks }, checks, pitches }
}

try {
  const singleSources = process.argv[2] === '--isolate'
  const inputs = process.argv.slice(singleSources ? 3 : 2)
  if (!inputs.length) throw new Error('缺少对照目录')
  checkDistinct(inputs.map((dir) => join(dir, 'original')))
  const tests = inputs.map((dir) => experiment(dir, singleSources))
  const trials = tests.map((t) => t.trial)
  const rows = evaluate(trials)
  const dense = trials.map((t) => ({ ...t, sections: t.sections.filter((s) => s.kind === 'fast') }))
  const paired = Object.fromEntries(
    Object.keys(dense[0]!.tracks)
      .filter((k) => k !== 'paired')
      .map((k) => [k, diagnose(dense, 'paired', k)]),
  )
  // 这里只比较两次预测对时间变换是否稳定，没有用标注，必须和准确率分开。
  const consistency = Object.fromEntries(
    Object.keys(paired).map((name) => {
      const comparisons = trials.map(({ tracks }) => compare(tracks.paired!, tracks[name]!, 50))
      const identical = trials.filter(
        ({ tracks }) => JSON.stringify(tracks.paired) === JSON.stringify(tracks[name]),
      ).length
      return [name, { ...summarize(comparisons), identical }]
    }),
  )
  process.stdout.write(
    JSON.stringify({
      rows,
      paired,
      consistency,
      checks: tests.map((t) => t.checks),
      pitches: tests.map((t) => t.pitches),
    }) + '\n',
  )
} catch {
  console.error('无法完成变速交叉对照，请检查原始与变速测量、本机离线依赖及参照。')
  process.exitCode = 1
}
