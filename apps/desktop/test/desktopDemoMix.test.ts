import { afterEach, expect, it, vi } from 'vitest'
import type { Command, Studio } from '../electron/host/bridge'
import { createNative, selectSample } from '../electron/renderer/audio'
import { backingLevel, leadTarget } from '../electron/renderer/demoMix'
import { demoTrack } from '../src/library/phrasing'
import { timbres, type Tone } from '../src/piano/timbres'

const track = demoTrack([[0, 360, 60, 63]])
const note = track[0]!
function signal() {
  const pcm = new DataView(new ArrayBuffer(22050 * 4))
  for (let i = 0; i < 11025; i++) {
    pcm.setInt16(i * 4, 4096, true)
    pcm.setInt16(i * 4 + 2, -4096, true)
  }
  return pcm
}

afterEach(() => vi.unstubAllGlobals())

it('双声道反相仍能测量起音附近的伴奏，静音和不含 PCM 的曲谱有界', () => {
  const pcm = signal()
  expect(backingLevel(note, pcm)).toBeCloseTo(20 * Math.log10(0.125))
  expect(backingLevel({ ...note, start: 0.9 }, pcm)).toBe(-100)
  expect(backingLevel({ ...note, start: 1.2 }, pcm)).toBe(backingLevel(note))
  expect(leadTarget(-100, 60)).toBeGreaterThan(0)
  expect(leadTarget(-25, 60)).toBeLessThan(leadTarget(-15, 60))
  expect(leadTarget(-15, 40)).toBeLessThan(leadTarget(-15, 75))
  expect(leadTarget(0, 127)).toBe(0.18)
})

it('乐队示范换音色时保持力度和分区，手弹、下一次独奏与跟练不沿用补偿', () => {
  vi.stubGlobal('AudioContext', class {})
  const queue: Command[] = []
  const api = { time: () => 0, load() {}, send: (c: Command) => queue.push(c) } as unknown as Studio
  const audio = createNative(api, 'piano')
  const player = { paused: true, pause() {} } as HTMLAudioElement
  const pcm = signal()
  const target = leadTarget(backingLevel(note, pcm), note.velocity)
  audio.beginTake()
  const band = audio.nativeBand(player, 0.25, pcm, true)
  band.schedule(0, 0, 0.25)
  expect(queue.at(-1)).toMatchObject({ type: 'backing', vocalDemo: true })
  const release = audio.playDemo(track, 0, 1, 0.05, 0.5)
  for (const tone of Object.keys(timbres) as Tone[]) {
    audio.changeTone(tone)
    expect(queue.at(-1)).toMatchObject({
      type: 'strike',
      note: {
        ...selectSample(tone, note.midi, note.velocity),
        leadRms: expect.closeTo(target, 6),
        offset: 0.05,
      },
    })
  }
  release()
  queue.length = 0
  audio.playKey(62)
  audio.beginTake()
  audio.playDemo(track, 0, 0)
  audio.nativeBand(player, 0.25, pcm).schedule(0, 0, 0.25)
  expect(queue.at(-1)).toMatchObject({ type: 'backing', vocalDemo: false })
  const strikes = queue.filter((c) => c.type === 'strike')
  expect(strikes).toHaveLength(2)
  for (const c of strikes) expect(c.note.leadRms).toBeUndefined()
})
