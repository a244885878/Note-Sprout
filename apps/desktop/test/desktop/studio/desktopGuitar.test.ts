import { it, expect } from 'vitest'
import { voicings } from '../../../src/library/score/arrangement'
import {
  frets,
  tuning,
  strings,
  stroke,
  voices,
  written,
  type Frets,
} from '../../../electron/renderer/guitar/strings'

it('标准六弦的 25 种和弦均含原根三音、五音，低音为根音，手位跨度不超过四品', () => {
  expect(Object.keys(frets)).toHaveLength(Object.keys(voicings).length + 1)
  for (const [key, shape] of Object.entries(frets)) {
    const [root, notes] =
      key === 'Bdim'
        ? ([11, [11, 2, 5]] as const)
        : ([
            voicings[key as keyof typeof voicings][0] % 12,
            voicings[key as keyof typeof voicings].slice(1).map((n) => n % 12),
          ] as const)
    const sounded = voices(shape).filter((n) => n !== null)
    expect(sounded[0]! % 12, key).toBe(root)
    expect(new Set(sounded.map((n) => n % 12)), key).toEqual(new Set(notes))
    const held = shape.filter((n) => n > 0)
    expect(Math.max(...held) - Math.min(...held)).toBeLessThan(4)
  }
  expect(written()).toEqual([])
  expect(
    written([
      { chords: ['F#', 'G'], section: '测试', chorus: false },
      { chords: ['G', 'F#'], section: '测试', chorus: false },
    ]),
  ).toEqual(['F#', 'G'])
})
it('按 6 到 1 弦编号，C 开放和弦跳过六弦，首音不会等静音弦', () => {
  expect(tuning).toEqual([40, 45, 50, 55, 59, 64])
  expect(voices(frets.C)).toEqual([null, 48, 52, 55, 60, 64])
  const a = stroke(frets.C, 'down', 20),
    b = stroke(frets.C, 'up', 20)
  expect(a.map((n) => n.index)).toEqual([1, 2, 3, 4, 5])
  expect(b.map((n) => n.index)).toEqual([5, 4, 3, 2, 1])
  expect(a.map((n) => n.delay)).toEqual([0, 0.02, 0.04, 0.06, 0.08])
  expect(stroke(frets.C, 0, 20)).toEqual([])
  expect(stroke(frets.D, 'down', 45)[0]?.delay).toBe(0)
  for (const shape of Object.values(frets)) {
    const up = stroke(shape, 'up', 80)
    expect(up.at(-1)!.delay).toBeLessThanOrEqual(0.225)
  }
})
it('同音不同弦并存，重拨只收同弦，切音取消全部预排', () => {
  const started: number[] = [],
    off: number[] = []
  const player = strings({
    context: { currentTime: 0, state: 'running', resume: async () => {}, close: async () => {} },
    play(midi) {
      const id = started.push(midi)
      return () => {
        off.push(id)
      }
    },
  })
  const same: Frets = [5, 0, -1, -1, -1, -1]
  player.play(same, 'up', 20)
  expect(started).toEqual([45, 45])
  expect(off).toEqual([])
  player.play(same, 1, 20)
  expect(off).toEqual([1])
  player.mute()
  player.mute()
  expect(off.sort()).toEqual([1, 2, 3])
})
