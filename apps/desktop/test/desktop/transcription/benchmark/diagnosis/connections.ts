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

// 在原有的一对一配对上核对连续两个起音。这里只做诊断，不改变主指标或生产识别。
// 一个起音能同时连向前后两个音，所以不能把失败对数当作错音数。
export function inspectConnections(
  take: readonly Note[],
  counts: ReturnType<typeof connections>,
): InspectStart {
  const position = new Map(take.map(([t], i) => [t, i]))
  let previous: { ref: Note; hit: Note | undefined; limit: number } | undefined
  return (ref, hit, limit) => {
    const last = previous
    previous = { ref, hit, limit }
    if (!last || last.limit !== limit || ref[0] - last.ref[1] > 20) return
    const step = ref[0] - last.ref[0]
    if (step > 250) return
    const repeat = ref[2] === last.ref[2]
    const before = last.hit
    for (const row of step <= 150 ? [counts.rapid, counts.tight] : [counts.rapid]) {
      row.total++
      if (repeat) row.repeated++
      if (!before || !hit) row.missing++
      else if (before[2] !== last.ref[2] || hit[2] !== ref[2]) row.wrong++
      else if (position.get(hit[0]) !== position.get(before[0])! + 1) row.inserted++
      else if (hit[0] - before[1] > 40) row.interrupted++
      else {
        row.intact++
        if (repeat) row.repeatedIntact++
      }
    }
  }
}
