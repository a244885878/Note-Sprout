/** 每次多留出一份时，两首测试录音共用一个模型。分组只用于隔离，不能传入识别。 */
export function folds<T, M>(samples: T[], learn: (rows: T[]) => M) {
  if (samples.length < 3) throw new Error('双份留出至少需要三份录音')
  const models = samples.map((_, i) => [learn(samples.filter((_, j) => j !== i))])
  for (let i = 0; i < samples.length; i++) {
    for (let j = i + 1; j < samples.length; j++) {
      const model = learn(samples.filter((_, k) => k !== i && k !== j))
      models[i]!.push(model)
      models[j]!.push(model)
    }
  }
  return models
}
