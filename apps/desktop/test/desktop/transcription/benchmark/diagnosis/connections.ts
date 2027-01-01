import type { InspectStart, Note } from '../alignment.ts'

function bucket() {
  return {
    total: 0,
    intact: 0,
    missing: 0,
    wrong: 0,
    inserted: 0,
    interrupted: 0,
    repeated: 0,
    repeatedIntact: 0,
  }
}

export function connections() {
  return { rapid: bucket(), tight: bucket() }
}

function changes() {
  return { retained: 0, recovered: 0, lost: 0, failed: 0 }
}

function transition(before: boolean, after: boolean) {
  return before ? (after ? 'retained' : 'lost') : after ? 'recovered' : 'failed'
}

export function compareConnections() {
  return {
    before: connections(),
    after: connections(),
    rapid: changes(),
    tight: changes(),
    repeated: changes(),
    runs: { isolated: changes(), longer: changes() },
  }
}

// 每份录音单独用第二个参照起音标识相邻对，防止同一时间的不同录音互相抵消。
export function observeConnections(
  counts: ReturnType<typeof compareConnections>,
  from: readonly Note[],
  to: readonly Note[],
) {
  const prior = new Map<number, boolean>()
  let previous: number | undefined
  let links = 0,
    allBefore = true,
    allAfter = true
  // 相邻对只有共用一个参照起点才属于同一串。串内任一处中断都不能算完整。
  // 按参照划分，避免漏了中间音以后反而多算两串较短的成功。
  function finish() {
    if (!links) return
    const bucket = links === 1 ? counts.runs.isolated : counts.runs.longer
    bucket[transition(allBefore, allAfter)]++
    links = 0
    previous = undefined
    allBefore = allAfter = true
  }
  const before = inspectConnections(from, counts.before, ({ second, intact }) => {
    prior.set(second[0], intact)
  })
  const after = inspectConnections(
    to,
    counts.after,
    ({ first, second, intact, tight, repeated }) => {
      const old = prior.get(second[0])
      if (old === undefined) throw new Error('两次比较需要同一组相邻参照音。')
      if (previous !== first[0]) finish()
      previous = second[0]
      links++
      allBefore &&= old
      allAfter &&= intact
      const state = transition(old, intact)
      counts.rapid[state]++
      if (tight) counts.tight[state]++
      if (repeated) counts.repeated[state]++
    },
  )
  return { before, after, finish }
}

// 在原有的一对一配对上核对连续两个起音。这里只做诊断，不改变主指标或生产识别。
// 一个起音能同时连向前后两个音，所以不能把失败对数当作错音数。
export function inspectConnections(
  take: readonly Note[],
  counts: ReturnType<typeof connections>,
  observe: (pair: {
    first: Note
    second: Note
    intact: boolean
    tight: boolean
    repeated: boolean
  }) => void,
): InspectStart {
  const position = new Map(take.map(([t], i) => [t, i]))
  let previous: { ref: Note; hit: Note | undefined; limit: number } | undefined
  return (ref, hit, limit) => {
    const last = previous
    previous = { ref, hit, limit }
    if (!last || last.limit !== limit || ref[0] - last.ref[1] > 20) return
    const step = ref[0] - last.ref[0]
    if (step > 250) return
    const previousKey = last.ref[2]
    const repeat = ref[2] === previousKey
    const before = last.hit
    function classify() {
      if (!before || !hit) return 'missing'
      if (before[2] !== previousKey || hit[2] !== ref[2]) return 'wrong'
      if (position.get(hit[0]) !== position.get(before[0])! + 1) return 'inserted'
      if (hit[0] - before[1] > 40) return 'interrupted'
      return 'intact'
    }
    const state = classify()
    for (const row of step <= 150 ? [counts.rapid, counts.tight] : [counts.rapid]) {
      row.total++
      if (repeat) row.repeated++
      row[state]++
      if (repeat && state === 'intact') row.repeatedIntact++
    }
    observe({
      first: last.ref,
      second: ref,
      intact: state === 'intact',
      tight: step <= 150,
      repeated: repeat,
    })
  }
}
