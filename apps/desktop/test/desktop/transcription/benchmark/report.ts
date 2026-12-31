import { readFileSync } from 'node:fs'
import { evaluate, type Trial } from './experiment.ts'

// 只从标准输入读取本地评估材料，不将原始参照或谱面打印到日志。
try {
  const items: Trial[] = JSON.parse(readFileSync(0, 'utf8'))
  const rows = evaluate(items)
  process.stdout.write(JSON.stringify(rows, null, 2) + '\n')
} catch {
  console.error('无法比较，请检查输入结构、分组、毫秒时间轴及单声部约束。')
  process.exitCode = 1
}
