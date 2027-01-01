import { checkDistinct } from '../controls/measurement.ts'

export function groups(args: string[]) {
  const cut = args.indexOf('--holdout')
  if (cut !== args.lastIndexOf('--holdout')) throw new Error('只能指定一次留出集')
  const holdout = cut !== -1
  const train = holdout ? args.slice(0, cut) : args
  const test = holdout ? args.slice(cut + 1) : train
  if (train.length < (holdout ? 1 : 2) || !test.length) throw new Error('缺少训练或测试录音')
  checkDistinct(holdout ? [...train, ...test] : train)
  return { train, test, holdout }
}
