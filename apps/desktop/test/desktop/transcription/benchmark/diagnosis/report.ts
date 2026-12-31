import { readFileSync } from 'node:fs'
import { diagnose } from './paired.ts'

try {
  const [from, to, ...rest] = process.argv.slice(2)
  if (!from || !to || rest.length) throw new Error()
  const report = diagnose(JSON.parse(readFileSync(0, 'utf8')), from, to)
  process.stdout.write(JSON.stringify(report, null, 2) + '\n')
} catch {
  console.error('请提供两个版本名，并从标准输入传入同一组单声部对照材料。')
  process.exitCode = 1
}
