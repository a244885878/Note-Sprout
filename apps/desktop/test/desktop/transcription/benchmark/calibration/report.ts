import { diagnose } from '../diagnosis/paired.ts'
import { evaluate } from '../experiment.ts'
import { compare } from './experiment.ts'

try {
  const trials = compare(process.argv.slice(2))
  const fast = trials.map((t) => ({ ...t, sections: t.sections.filter((s) => s.kind === 'fast') }))
  const result = {
    scores: evaluate(trials),
    pooled: diagnose(fast, 'paired', 'pooled'),
    separate: diagnose(fast, 'paired', 'separate'),
  }
  process.stdout.write(JSON.stringify(result) + '\n')
} catch {
  console.error('逐键校准对照未完成，请检查录音分组、可判区、原速测量和离线训练环境。')
  process.exitCode = 1
}
