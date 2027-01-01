import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkDistinct, recording } from '../../controls/measurement.ts'
import type { Trial } from '../../experiment.ts'
import { study } from './study.ts'
import { reviewPitch } from '../../controls/independent/pitch.ts'
import { reviewAttacks } from '../../controls/independent/attacks.ts'

try {
  const args = process.argv.slice(2)
  const includeHits = args.includes('--all-pairs')
  const wide = args.includes('--include-disputed')
  const pitch = args.includes('--pitch')
  const attacks = args.includes('--attacks')
  const enumerate = args.includes('--enumerate')
  const joint = args.includes('--joint')
  const dirs = args.filter(
    (s) =>
      ![
        '--all-pairs',
        '--include-disputed',
        '--pitch',
        '--enumerate',
        '--attacks',
        '--joint',
      ].includes(s),
  )
  if (!dirs.length) throw new Error()
  checkDistinct(dirs)
  const results = dirs.map((dir) => {
    const { reference, sections } = JSON.parse(
      readFileSync(join(dir, 'trial.json'), 'utf8'),
    ) as Trial
    const dense = sections.filter((s) => s.kind === 'fast')
    const ranges = wide ? dense.map((s) => ({ ...s, ignore: [] })) : dense
    const input = recording(dir)
    const missed: Trial['reference'] = []
    const result = study(input, reference, ranges, {
      includeHits,
      enumerate,
      transfer: joint ? 'joint' : 'prefix',
      onFailedStart: (note) => missed.push(note),
    })
    return {
      ...result,
      pitch: pitch ? reviewPitch(input, reference, ranges, missed) : undefined,
      attacks: attacks ? reviewAttacks(input, reference, ranges, missed) : undefined,
    }
  })
  process.stdout.write(
    JSON.stringify({ includeHits, wide, joint: joint || undefined, results }) + '\n',
  )
} catch {
  console.error('无法完成快速连接复核，请检查音频测量、分组、参照和路径分值。')
  process.exitCode = 1
}
