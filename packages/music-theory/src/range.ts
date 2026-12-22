import { keyboardMap, maxOctave, minOctave } from './keyboard'

const ranges = Array.from({ length: maxOctave - minOctave + 1 }, (_, i) => {
  const octave = minOctave + i
  const keys = keyboardMap(octave)
  return { octave, low: keys[0]!.midi, high: keys.at(-1)!.midi }
})

// 仅改变物理键位，不移调。每小节从当前位置开始，选能容纳最长连续音列的音区。
// 多个音区都能覆盖时，优先保持原来的指法，其次选最近的一档。
export function planOctaves(bars: readonly (readonly number[])[]) {
  const plan: number[] = []
  let previous = 0
  for (const bar of bars) {
    let start = 0
    while (start < bar.length) {
      let candidates = ranges
      let end = start
      while (end < bar.length) {
        const midi = bar[end]!
        const valid = candidates.filter(
          ({ low, high }) => Number.isInteger(midi) && midi >= low && midi <= high,
        )
        if (!valid.length) break
        candidates = valid
        end++
      }
      if (start === end) throw new RangeError('音符超出 88 键范围')
      previous = candidates.reduce((a, b) =>
        Math.abs(a.octave - previous) <= Math.abs(b.octave - previous) ? a : b,
      ).octave
      while (start < end) {
        plan.push(previous)
        start++
      }
    }
  }
  return plan
}
