import { expect, it } from 'vitest'
import { pair } from '../../../engine/fixture'
import { gather } from '../../../../../../electron/renderer/transcription/engine/evidence/blend'
import { keys, lowestKey } from '../../../../../../electron/renderer/transcription/engine/input'
import { replay } from './constrain'

// 在全静音特征上直接提供有限的可选起点和帧收益。
// 禁用波形带来的其他起音，只剩普通换键、同键、保持和休止。
// 每个目标键只在自己的窗口有候选，枚举所有合法的两个音及四个端点。
it('与两个起点及收声的独立穷举同分，长休止不能挤走仍可连接的路径', () => {
  const ms = 283
  const count = Math.ceil(ms / 10)
  for (const distance of [0, 1, 2, 12]) {
    const a = 55,
      b = a + distance
    for (const gap of [0, 3, 7]) {
      const e = gather(pair(ms), ms)
      const left = { from: 2, until: 4, key: a },
        right = { from: 13, until: 15, key: b }
      for (const { from, until, key } of [left, right]) {
        for (let i = from; i < until; i++) e.proposals[i]!.push(key)
      }
      e.scores.fill(-5)
      const score = (i: number, k: number) => i * keys + k - lowestKey
      for (let i = 0; i < count; i++) {
        if (i >= 2 && i < 13 - gap) e.scores[score(i, a)] = 0.8
        if (i >= 13 && i < 26) e.scores[score(i, b)] = 1.2
      }
      const event = (start: number, end: number, key: number) => {
        const len = Math.min(end * 10, ms) - 10 * start
        if (len < 30) return -Infinity
        let x = -(Math.max(0, 140 - len) ** 2) * 0.00048
        for (let i = start; i < end; i++) x += e.scores[score(i, key)]!
        return x
      }
      const jump =
        distance === 0 ? 7 * 0.595 : 4.75 + (distance === 1 ? 1.55 : distance === 12 ? 1.2 : 0)
      let best = -Infinity
      for (let i = 2; i < 4; i++)
        for (let k = 13; k < 15; k++)
          for (let j = k - 4; j <= k; j++)
            for (let l = k + 3; l <= count; l++) {
              const value =
                event(i, j, a) + event(k, l, b) - 5.4 - 1.2 - (j === k ? jump : 1.2 + 5.4)
              best = Math.max(best, value)
            }
      const solver = replay(e, ms)
      const forced = solver.constrain(left, right)!
      expect(forced.result.notes).toHaveLength(2)
      expect(forced.result.value).toBeCloseTo(best, 8)
      const anchors = solver.enumerate(left, right)
      expect(anchors).toMatchObject({ tried: 4, feasible: 4 })
      expect(anchors.bestGap).toBeCloseTo(forced.gap, 8)
    }
  }
})
