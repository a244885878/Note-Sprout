import { connections, inspectConnections } from '../../diagnosis/connections.ts'
import { compareSections, type Excerpt } from '../../window.ts'
import type { Note } from '../../alignment.ts'

// 同一首内用参照起点识别单音，用第二个起点识别相邻对，按整串的首个起点合并连对。
function marks(reference: Note[], take: Note[], sections: Excerpt[]) {
  const onsets = new Map<number, boolean>(),
    pairs = new Map<number, boolean>(),
    repeated = new Map<number, boolean>(),
    tight = new Map<number, boolean>(),
    runs = new Map<number, boolean>()
  let start = -1,
    end = -1,
    entire = false
  const observe = inspectConnections(take, connections(), (item) => {
    const { first, second, intact } = item
    pairs.set(second[0], intact)
    if (item.repeated) repeated.set(second[0], intact)
    if (item.tight) tight.set(second[0], intact)
    if (end === first[0]) {
      entire &&= intact
      runs.set(start, entire)
    } else {
      start = first[0]
      entire = intact
    }
    end = second[0]
  })
  compareSections(reference, take, sections, 50, (note, hit, limit) => {
    onsets.set(note[0], hit?.[2] === note[2])
    observe(note, hit, limit)
  })
  return { onsets, pairs, repeated, tight, runs }
}

/** 先对同一参照位置比较各折，再去掉位置。第 i 项是少一首训练录音后仍命中 i 次的数量。 */
function distribution(old: Map<number, boolean>, results: Map<number, boolean>[]) {
  const list = () => new Array<number>(results.length).fill(0)
  const retained = list(),
    recovered = list(),
    lost = list(),
    failed = list()
  const [primary, ...other] = results
  for (const [key, known] of old) {
    const current = primary!.get(key)
    const bucket = known ? (current ? retained : lost) : current ? recovered : failed
    const count = other.reduce((n, row) => n + Number(row.get(key)), 0)
    bucket[count] = bucket[count]! + 1
  }
  return { retained, recovered, lost, failed }
}

export function stability(
  reference: Note[],
  sections: Excerpt[],
  baseline: Note[],
  takes: Note[][],
) {
  if (takes.length < 3) throw new Error('需要单份留出结果和至少两次减量复测')
  const original = marks(reference, baseline, sections)
  const rows = takes.map((take) => marks(reference, take, sections))
  const count = (key: keyof typeof original) =>
    distribution(
      original[key],
      rows.map((r) => r[key]),
    )
  return {
    onsets: count('onsets'),
    pairs: count('pairs'),
    repeated: count('repeated'),
    tight: count('tight'),
    runs: count('runs'),
  }
}
