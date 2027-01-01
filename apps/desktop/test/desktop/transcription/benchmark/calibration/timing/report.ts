import { diagnose } from '../../diagnosis/paired.ts'
import { evaluate } from '../../experiment.ts'
import { compare, type Review } from './experiment.ts'

try {
  const engine = 'demucs-web/fft'
  const { fft } = await import(/* @vite-ignore */ engine)
  const routes: Review[] | undefined = process.argv[2] === '--routes' ? [] : undefined
  const rows = compare(process.argv.slice(routes ? 3 : 2), fft, routes && ((r) => routes.push(r)))
  const fast = rows.map((t) => ({ ...t, sections: t.sections.filter((x) => x.kind === 'fast') }))
  const result = {
    scores: evaluate(rows),
    routes,
    timing: diagnose(fast, 'paired', 'timing'),
    contribution: diagnose(fast, 'selection', 'timing'),
  }
  process.stdout.write(JSON.stringify(result) + '\n')
} catch {
  console.error('换键时序对照未完成，请检查录音分组、测量、训练样本和本机 Praat 依赖。')
  process.exitCode = 1
}
