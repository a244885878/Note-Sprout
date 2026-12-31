// 实验用的单声部原速毫秒时间轴。允许静音和短于客户端存储下限的模型候选。
export type Note = readonly [start: number, end: number, key: number, ...other: number[]]
type Notes = readonly Note[]

export function validate(track: Notes) {
  let last = 0
  for (const [a, b, key] of track) {
    if (![a, b, key].every(Number.isSafeInteger) || a < last || b <= a || key < 0 || key > 127)
      throw new Error('请检查单声部时间轴和整音键位。')
    last = b
  }
}

type Path = {
  ref: number
  take: number
  correct: number
  paired: number
  deviation: number
  prev?: Path
}

function prefer(left: Path, right?: Path) {
  if (!right) return left
  if (left.correct !== right.correct) return left.correct > right.correct ? left : right
  if (left.paired !== right.paired) return left.paired > right.paired ? left : right
  return left.deviation <= right.deviation ? left : right
}

// 只构造窗口内的候选对。前缀树按试听谱的下标查找不交叉的最佳前驱。
// 同一参照音的所有候选都查完后才能写回，防止一次起音被重复利用。
export function align(ref: Notes, take: Notes, tolerance: number) {
  const tree: Path[] = []
  const empty: Path = { ref: -1, take: -1, correct: 0, paired: 0, deviation: 0 }
  function before(end: number) {
    let top = empty
    for (let i = end; i > 0; i -= i & -i) top = prefer(top, tree[i])
    return top
  }
  let first = 0
  for (const [i, [time, , key]] of ref.entries()) {
    const options: Path[] = []
    while (first < take.length && take[first]![0] < time - tolerance) first++
    for (let j = first; j < take.length; j++) {
      const [on, , pitch] = take[j]!
      if (on > time + tolerance) break
      const prev = before(j)
      options.push({
        ref: i,
        take: j,
        prev,
        correct: prev.correct + Number(key === pitch),
        paired: prev.paired + 1,
        deviation: prev.deviation + Math.abs(on - time),
      })
    }
    for (const p of options)
      for (let j = p.take + 1; j <= take.length; j += j & -j) tree[j] = prefer(p, tree[j])
  }
  const indices = new Int32Array(ref.length).fill(-1)
  const best = before(take.length)
  for (let p = best; p.prev; p = p.prev) indices[p.ref] = p.take
  return indices
}

// 按两个有序区间的交集精确累计毫秒，漏一整音和连音中断都能被发现。
export function coverage(ref: Notes, take: Notes) {
  let voiced = 0,
    sounding = 0,
    common = 0,
    pitchMismatch = 0,
    i = 0
  for (const [a, b] of take) sounding += b - a
  for (const [a, b, key] of ref) {
    voiced += b - a
    while (i < take.length && take[i]![1] <= a) i++
    for (let j = i; j < take.length && take[j]![0] < b; j++) {
      const [on, off, pitch] = take[j]!
      const overlap = Math.min(b, off) - Math.max(on, a)
      common += overlap
      if (pitch !== key) pitchMismatch += overlap
    }
  }
  return { voiced, silentInside: voiced - common, falseSound: sounding - common, pitchMismatch }
}

export function emptyCounts() {
  return {
    correct: 0,
    wrong: 0,
    missing: 0,
    extra: 0,
    onsetError: 0,
    endError: 0,
    comparableEnds: 0,
    uncertainExtra: 0,
    uncertainMissing: 0,
    repeats: 0,
    repeatHits: 0,
    broken: 0,
    brokenMs: 0,
    voiced: 0,
    silentInside: 0,
    falseSound: 0,
    pitchMismatch: 0,
  }
}
export type Comparison = ReturnType<typeof emptyCounts>

export type InspectStart = (note: Note, hit: Note | undefined, end: number) => void

// 同一段连续时间只配对一次。匹配结果和相邻关系按参照起点归组，未配对的多音跟随实际起点。
export function countStarts(
  ref: Notes,
  take: Notes,
  tolerance: number,
  end: number,
  group: (at: number) => Comparison,
  inspect?: InspectStart,
) {
  if (!Number.isSafeInteger(tolerance) || tolerance < 0)
    throw new Error('起音容差必须为非负整数毫秒。')
  const indices = align(ref, take, tolerance)
  const taken = new Set(indices)
  const extra: Note[] = [],
    missing: Note[] = []
  for (const [j, [on]] of take.entries())
    if (!taken.has(j)) {
      group(on).extra++
      extra.push(take[j]!)
    }
  for (const [i, [a, b, key]] of ref.entries()) {
    const j = indices[i]!
    const note = take[j]
    const row = group(a)
    inspect?.(ref[i]!, note, end)
    const hit = note && note[2] === key
    if (hit) {
      row.correct++
      row.onsetError += Math.abs(a - note[0])
      if (b <= end && note[1] <= end) {
        row.comparableEnds++
        row.endError += Math.abs(b - note[1])
      }
    } else if (note) row.wrong++
    else {
      row.missing++
      missing.push(ref[i]!)
    }
    if (!i) continue
    const previous = ref[i - 1]!
    const last = indices[i - 1]!
    const prior = take[last]
    const consecutive = !!hit && prior && prior[2] === previous[2] && j === last + 1
    const gap = a - previous[1]
    if (previous[2] === key && gap <= 100) {
      row.repeats++
      if (consecutive) row.repeatHits++
    }
  }
  return { missing, extra }
}

// 只测参照乐句中间被两次实际声音夹住的空白。键位错误、短碎音不取消这项检查。
// 原声已有的换气不计入损失，首尾整体漏唱另由时长覆盖和漏音计数反映。
export function countBreaks(ref: Notes, take: Notes, group: (at: number) => Comparison) {
  let first = 0
  for (let i = 1; i < take.length; i++) {
    const a = take[i - 1]![1],
      b = take[i]![0]
    if (b - a <= 40) continue
    while (first < ref.length && ref[first]![1] < a) first++
    if (first === ref.length || ref[first]![0] > a) continue
    let last = first,
      loss = 0
    while (last < ref.length && ref[last]![0] < b) {
      const [start, end] = ref[last]!
      if (last > first && start - ref[last - 1]![1] > 20) break
      loss += Math.min(b, end) - Math.max(a, start)
      if (end >= b) {
        if (loss > 40) {
          const row = group(a)
          row.broken++
          row.brokenMs += loss
        }
        break
      }
      last++
    }
  }
}

export function compare(ref: Notes, take: Notes, tolerance = 50) {
  validate(ref)
  validate(take)
  const row = emptyCounts()
  countStarts(ref, take, tolerance, Infinity, () => row)
  countBreaks(ref, take, () => row)
  return { ...row, ...coverage(ref, take) }
}

function ratio(n: number, d: number) {
  return d ? n / d : null
}
export function summarize(rows: readonly Comparison[]) {
  const tally = emptyCounts()
  for (const row of rows)
    for (const k of Object.keys(tally) as (keyof Comparison)[]) tally[k] += row[k]
  const { correct, wrong, missing, extra } = tally
  const expected = correct + wrong + missing
  const actual = correct + wrong + extra
  return {
    ...tally,
    expected,
    actual,
    precision: ratio(correct, actual),
    recall: ratio(correct, expected),
    f1: ratio(2 * correct, expected + actual),
    meanOnsetMs: ratio(tally.onsetError, correct),
    meanEndMs: ratio(tally.endError, tally.comparableEnds),
  }
}
