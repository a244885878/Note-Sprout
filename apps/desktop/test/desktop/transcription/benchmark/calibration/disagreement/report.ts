import { diagnose } from '../../diagnosis/paired.ts'
import { evaluate } from '../../experiment.ts'
import { compare } from './experiment.ts'
try {
  const engine = 'demucs-web/fft'
  const { fft } = await import(/* @vite-ignore */ engine)
  const rows = compare(process.argv.slice(2), fft)
  const fast = rows.map((t) => ({ ...t, sections: t.sections.filter((x) => x.kind === 'fast') }))
  const result = {
    scores: evaluate(rows),
    change: diagnose(fast, 'paired', 'change'),
    selection: diagnose(fast, 'paired', 'selection'),
    contribution: diagnose(fast, 'change', 'selection'),
  }
  process.stdout.write(JSON.stringify(result) + '\n')
} catch {
  console.error('测音分歧对照未完成，请检查录音分组、测量、训练样本和本机 Praat 依赖。')
  process.exitCode = 1
}
