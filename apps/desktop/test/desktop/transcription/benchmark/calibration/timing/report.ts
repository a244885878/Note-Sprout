import { diagnose } from '../../diagnosis/paired.ts'
import { evaluate } from '../../experiment.ts'
import { compare, type Review } from './experiment.ts'

try {
  const engine = 'demucs-web/fft'
  const { fft } = await import(/* @vite-ignore */ engine)
  const args = process.argv.slice(2)
  const texture = args[0] === '--texture'
  if (texture) args.shift()
  const routes: Review[] | undefined = args[0] === '--routes' ? [] : undefined
  if (routes) args.shift()
  const rows = compare(args, fft, routes && ((r) => routes.push(r)), texture)
  const current = texture ? 'texture' : 'timing'
  const fast = rows.map((t) => ({ ...t, sections: t.sections.filter((x) => x.kind === 'fast') }))
  const result = {
    scores: evaluate(rows),
    routes,
    [current]: diagnose(fast, 'paired', current),
    contribution: diagnose(fast, texture ? 'timing' : 'selection', current),
  }
  process.stdout.write(JSON.stringify(result) + '\n')
} catch {
  console.error('换键时序对照未完成，请检查录音分组、测量、训练样本和本机 Praat 依赖。')
  process.exitCode = 1
}
