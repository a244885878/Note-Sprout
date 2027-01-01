import { diagnose } from '../../diagnosis/paired.ts'
import { stability } from '../stability/compare.ts'
import { compare, directions, variants } from './experiment.ts'
import { edges, samples } from './origin.ts'

try {
  const engine = 'demucs-web/fft'
  const { fft } = await import(/* @vite-ignore */ engine)
  const rows = compare(process.argv.slice(2), fft)
  // 同一条预测先对原网格，再按实际平移量校时。两套计数不能相加。
  const shifts = directions.map((direction) => {
    const prefix = direction + '.'
    const results = variants.map((variant) => {
      const key = prefix + variant
      return {
        variant,
        grid: diagnose(rows, variant, key),
        aligned: diagnose(rows, variant, key + '.aligned'),
        adjustment: diagnose(rows, key, key + '.aligned'),
        edges: rows.map(({ reference, sections, tracks }) =>
          edges(reference, tracks[key]!, sections, direction),
        ),
      }
    })
    return {
      direction,
      results,
      recovery: diagnose(rows, prefix + 'paired', prefix + 'texture'),
      alignedRecovery: diagnose(rows, prefix + 'paired.aligned', prefix + 'texture.aligned'),
      contribution: diagnose(rows, prefix + 'timing', prefix + 'texture'),
    }
  })
  const common = variants.map((variant) => ({
    variant,
    items: rows.map(({ reference, sections, tracks }) =>
      stability(reference, sections, tracks.paired!, [
        tracks[variant]!,
        ...directions.map((d) => tracks[d + '.' + variant]!),
      ]),
    ),
  }))
  process.stdout.write(JSON.stringify({ samples, shifts, common }) + '\n')
} catch {
  console.error('起点复测未完成，请核对分组、双路平移测量、快句窗口和本机训练环境。')
  process.exitCode = 1
}
