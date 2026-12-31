import { expect, it } from 'vitest'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'
import { pair } from '../fixture'

const first = { at: 100, end: 240, key: 62 }
const tail = { at: 480, end: 5700, key: 66 }
it('只有头部对上、后面整段混音消失时不能通过', () => {
  expect(transcribe(pair(6000, [first, tail], [first])).verified).toBe(false)
  expect(transcribe(pair(6000, [first, tail])).verified).toBe(true)
})
it('前半段完整，尾部人声仍在而混音消失时也不能通过', () => {
  const a = { at: 60, end: 4900, key: 65 },
    b = { at: 5100, end: 5800, key: 64 }
  expect(transcribe(pair(6000, [a, b], [a])).verified).toBe(false)
})
it.each(['world', 'swift', 'polyphony', 'syllables'] as const)(
  '缺少整路 %s 的有效观测时不算双路通过',
  (field) => {
    for (const role of ['mix', 'vocal'] as const) {
      const x = pair(6000, [first, tail])
      x[role].frames[field].fill(0)
      expect(transcribe(x).verified).toBe(false)
    }
  },
)
it('短时冲突和真实的长休息仍可通过', () => {
  const a = { at: 100, end: 1280, key: 65 },
    b = { at: 4500, end: 4740, key: 63 }
  expect(transcribe(pair(5100, [a, b], [a, { ...b, key: 60 }])).verified).toBe(true)
})
