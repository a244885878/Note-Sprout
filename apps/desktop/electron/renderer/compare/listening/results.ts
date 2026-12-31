import { version } from '../../../version.mjs'
import { rate } from './levels'
import { experiments, versionsFor, type Subject } from './subjects'

export const topics = [
  '同键连击',
  '起音',
  '收音',
  '力度变化',
  '乐句重音',
  '经过音',
  '换气留白',
  '慢句衔接',
  '换和弦',
  '踏板余响',
  '副歌起伏',
  '音准',
  '伴奏平衡',
  '金属感',
  '嗡声',
] as const
export type Marks = { a?: number; b?: number; focus?: (typeof topics)[number] }
export type Ballot = {
  reversed: boolean
  pick: number
  ensemble: boolean
  marks: Marks
  heardShare?: [number, number]
}

// 不持有曲谱、录音或文件路径。关闭对照窗口后，编号和结果一同释放。
export function numberSources() {
  const numbers = new WeakMap<object, number>()
  let count = 0
  return (source: object) => {
    if (!numbers.has(source)) numbers.set(source, ++count)
    return numbers.get(source)!
  }
}

export function hasPiano(pcm: Float32Array | Uint8Array, from: number, to: number) {
  if (pcm instanceof Uint8Array)
    return pcm
      .subarray(Math.max(0, Math.ceil(from * 100 - 1e-8)), Math.floor(to * 100 + 1e-8))
      .some(Boolean)
  const first = Math.max(0, Math.ceil(rate * from)) * 2
  const end = Math.min(pcm.length, Math.floor(rate * to) * 2)
  for (let i = first; i < end; i++) if (Math.abs(pcm[i]!) > 0.00001) return true
  return false
}

// 只累计实际走过的有声区间，同一位置反复播放不重复计数。琴声独奏与合奏分开。
export function listeningShare(a: Uint8Array, b: Uint8Array) {
  const totals = [a, b].map((t) => t.reduce((n, x) => n + Number(!!x), 0))
  const bins = Array.from({ length: 4 }, () => new Uint8Array(a.length))
  const count = [0, 0, 0, 0]
  const share = (i: number) => Math.floor((100 * count[i]!) / Math.max(1, totals[i % 2]!))
  return {
    reset() {
      bins.forEach((b) => b.fill(0))
      count.fill(0)
    },
    add(index: number, from: number, to: number) {
      const data = index % 2 ? b : a
      const seen = bins[index]!
      const stop = Math.min(data.length, Math.floor(to * 100 + 1e-8))
      for (let i = Math.max(0, Math.ceil(from * 100 - 1e-8)); i < stop; i++)
        if (data[i] && !seen[i]) {
          seen[i] = 1
          count[index]!++
        }
    },
    read(band: boolean): [number, number] {
      const i = band ? 2 : 0
      return [share(i), share(i + 1)]
    },
  }
}
export function validMarks({ a, b }: Marks) {
  if (a === undefined && b === undefined) return true
  return [a, b].every((n) => n !== undefined && n >= 0 && n <= 10)
}

type Material = {
  song?: number
  key?: number
  layer?: number
  bank?: number
}

type Passage = {
  piano: Subject
  start: number
  duration: number
  values: { trimDb: number }
}

export function result(
  { pick, reversed, ensemble, marks, heardShare }: Ballot,
  { piano, start, duration, values }: Passage,
  { song, key, layer, bank }: Material,
) {
  if (![0, 1, 2].includes(pick) || !validMarks(marks)) throw new Error('请检查本轮选择和评分。')
  const [reference, candidate] = versionsFor(piano)
  const winner: 'tie' | 'reference' | 'candidate' =
    pick === 2 ? 'tie' : pick === Number(reversed) ? 'reference' : 'candidate'
  return {
    ...(heardShare ? { heardShare } : {}),
    subject: piano,
    subjectName: experiments[piano],
    mix: ensemble ? '合奏' : '独奏',
    song,
    key,
    layer,
    bank,
    start,
    duration,
    reference,
    candidate,
    versionA: reversed ? candidate : reference,
    versionB: reversed ? reference : candidate,
    choice: ['A', 'B', '听不出区别'][pick]!,
    winner,
    referenceScore: reversed ? marks.b : marks.a,
    candidateScore: reversed ? marks.a : marks.b,
    focus: marks.focus && topics.includes(marks.focus) ? marks.focus : undefined,
    trimDb: Number(values.trimDb.toFixed(2)),
  }
}
export type Result = ReturnType<typeof result>

export function summarize(records: Result[]) {
  const groups = new Map<string, Result[]>()
  for (const row of records) {
    const id = [
      row.subject,
      row.mix,
      row.heardShare ? 'whole' : row.song === undefined ? 'key' : 'song',
      row.bank,
    ].join('/')
    const entries = groups.get(id) ?? []
    entries.push(row)
    groups.set(id, entries)
  }
  return Array.from(groups.values(), (rows) => {
    const { subject, subjectName, mix, bank, reference, candidate, song } = rows[0]!
    const scored = rows.filter(
      (r) => r.referenceScore !== undefined && r.candidateScore !== undefined,
    )
    const mean = (name: 'referenceScore' | 'candidateScore') =>
      scored.length
        ? Number((scored.reduce((sum, r) => sum + r[name]!, 0) / scored.length).toFixed(2))
        : undefined
    return {
      subject,
      subjectName,
      mix,
      bank,
      reference,
      candidate,
      kind: rows[0]!.heardShare ? '整曲模式' : song === undefined ? '试键' : '曲谱',
      songs: new Set(rows.flatMap((r) => (r.song === undefined ? [] : [r.song]))).size,
      votes: rows.length,
      referenceWins: rows.filter((r) => r.winner === 'reference').length,
      candidateWins: rows.filter((r) => r.winner === 'candidate').length,
      ties: rows.filter((r) => r.winner === 'tie').length,
      scored: scored.length,
      referenceMean: mean('referenceScore'),
      candidateMean: mean('candidateScore'),
    }
  })
}

export const report = (records: Result[]) =>
  JSON.stringify({ schema: 1, version, summary: summarize(records), records }, null, 2)
