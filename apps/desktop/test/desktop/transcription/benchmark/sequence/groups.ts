import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// 摘要只拦截重复输入，不进入特征、模型和报告。不同版本的同曲仍须在实验前分组。
export function groups(args: string[]) {
  const cut = args.indexOf('--holdout')
  if (cut !== args.lastIndexOf('--holdout')) throw new Error('只能指定一次留出集')
  const holdout = cut !== -1
  const train = holdout ? args.slice(0, cut) : args
  const test = holdout ? args.slice(cut + 1) : train
  if (train.length < (holdout ? 1 : 2) || !test.length) throw new Error('缺少训练或测试录音')
  const ids = new Set<string>()
  for (const dir of holdout ? [...train, ...test] : train) {
    const lanes = ['mix.pcm', 'vocal.pcm'].map((file) =>
      createHash('sha256')
        .update(readFileSync(join(dir, file)))
        .digest('hex'),
    )
    for (const id of lanes) if (ids.has(id)) throw new Error('重复录音')
    for (const id of lanes) ids.add(id)
  }
  return { train, test, holdout }
}
