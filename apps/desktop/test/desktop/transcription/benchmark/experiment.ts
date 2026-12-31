import { summarize, type Note } from './alignment.ts'
import { compareSections, type Excerpt } from './window.ts'

export type Trial = {
  reference: Note[]
  tracks: Record<string, Note[]>
  sections: (Excerpt & { kind: string })[]
}

// 每份文件提供相同的一组对照；输出不带路径、录音标识或逐音信息。
export function evaluate(trials: readonly Trial[]) {
  if (!trials.length) throw new Error('未提供参照实验。')
  const variants = Object.keys(trials[0]!.tracks).sort()
  const groups = new Set<string>(['all'])
  for (const t of trials) {
    const keys = Object.keys(t.tracks).sort()
    if (
      !keys.length ||
      keys.length !== variants.length ||
      keys.some((v, i) => !v.trim() || v !== variants[i])
    )
      throw new Error('存在缺测或不一致的对照组。')
    if (!t.sections.length) throw new Error('请先固定评估窗口。')

    for (const window of t.sections) {
      if (!window.kind.trim() || window.kind === 'all')
        throw new Error('窗口需要分组、排序且不得重叠。')
      groups.add(window.kind)
    }
  }
  const result = []
  for (const tolerance of [30, 50, 75]) {
    for (const trusted of [true, false]) {
      for (const variant of variants) {
        const matched = trials.map((t) => {
          const windows = trusted ? t.sections : t.sections.map((w) => ({ ...w, ignore: [] }))
          return compareSections(t.reference, t.tracks[variant]!, windows, tolerance)
        })
        for (const group of groups) {
          const items = matched.map((trial, i) => {
            const rows = trial.filter(
              (_, j) => group === 'all' || trials[i]!.sections[j]!.kind === group,
            )
            return {
              number: i + 1,
              clips: rows.filter((r) => r.validMs > 0).length,
              validMs: rows.reduce((n, r) => n + r.validMs, 0),
              ...summarize(rows),
            }
          })
          result.push({
            variant,
            group,
            trusted,
            tolerance,
            clips: items.reduce((n, r) => n + r.clips, 0),
            validMs: items.reduce((n, r) => n + r.validMs, 0),
            ...summarize(items),
            items,
          })
        }
      }
    }
  }
  return result
}
