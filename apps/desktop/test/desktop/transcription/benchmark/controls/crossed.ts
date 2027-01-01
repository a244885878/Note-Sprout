import { summarize, validate, type Note } from '../alignment.ts'
import { compareSections, type Excerpt } from '../window.ts'
import { centralPitches } from './parts.ts'

// 只交换模型的时间与键位信息，不用参照修改预测，也不重新挑选配对。
// 先在全曲上读供方的音高，再按起音单独匹配一次，所有列共享这些匹配。
// 供方空白或并列也算未命中，不能靠消掉难判的起音提高正确率。
export function crossBoundaries(
  reference: readonly Note[],
  boundaries: readonly Note[],
  tracks: Readonly<Record<string, readonly Note[]>>,
  sections: readonly Excerpt[],
) {
  validate(reference)
  validate(boundaries)
  const blind = ([a, b]: Note): Note => [a, b, 0]
  const keys = new Map(reference.map(([a, , k]) => [a, k]))
  const indices = new Map(boundaries.map(([a], i) => [a, i]))
  const matches: [number, number][] = []
  const rows = compareSections(
    reference.map(blind),
    boundaries.map(blind),
    sections,
    50,
    ([at], hit) => {
      if (hit) matches.push([indices.get(hit[0])!, keys.get(at)!])
    },
  )
  const { expected, correct: matched, missing, extra } = summarize(rows)
  const pitch = Object.fromEntries(
    Object.entries(tracks).map(([label, take]) => {
      const pitches = centralPitches(boundaries, take)
      const counts = { correct: 0, wrong: 0, empty: 0, tied: 0 }
      for (const [i, target] of matches) {
        const key = pitches[i]!
        if (key === 'empty' || key === 'tied') counts[key]++
        else if (key === target) counts.correct++
        else counts.wrong++
      }
      return [label, counts] as const
    }),
  )
  return { expected, matched, missing, extra, pitch }
}
