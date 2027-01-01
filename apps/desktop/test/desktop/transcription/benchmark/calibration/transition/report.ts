import { diagnose } from '../../diagnosis/paired.ts'
import { evaluate } from '../../experiment.ts'
import { compare } from './experiment.ts'
try {
  const engine = 'demucs-web/fft'
  const { fft } = await import(/* @vite-ignore */ engine)
  const rows = compare(process.argv.slice(2), fft)
  const dense = rows.map((t) => ({ ...t, sections: t.sections.filter((s) => s.kind === 'fast') }))
  const result = {
    scores: evaluate(rows),
    wave: diagnose(dense, 'paired', 'wave'),
    change: diagnose(dense, 'paired', 'change'),
    contribution: diagnose(dense, 'wave', 'change'),
  }
  process.stdout.write(JSON.stringify(result) + '\n')
} catch {
  console.error('换键校准未完成，请检查分组、测量、可判区和本机 Praat 依赖。')
  process.exitCode = 1
}
