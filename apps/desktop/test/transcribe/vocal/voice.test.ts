import { expect, test, vi } from 'vitest'
import { arrange } from '../../../src/library/score/arrangement'
import { vocalScore } from '../../../src/transcribe/pipeline/vocalScore'
import { recordedBand } from '../../../src/band/recording/recorded'
import { playNote } from '../../../src/piano/session/session'
import { pack, unpack } from '../../../../../tools/converter/src/score'

test('分轨后保留休止和全曲长度，弹唱谱与人声谱不同，练习不要求弹休止符', () => {
  const length = 8000 * 8
  const wave = (hz: number, i: number) => Math.sin((2 * Math.PI * i * hz) / 8000)
  const voice = Float32Array.from({ length }, (_, i) =>
    i < 16000 || (i >= 24000 && i < 32000) ? 0 : wave(i < 24000 ? 440 : 392, i) * 0.2,
  )
  const rhythm = Float32Array.from({ length }, (_, i) => (i % 4000 < 220 ? wave(120, i) : 0))
  const bass = Float32Array.from({ length }, (_, i) => wave(110, i))
  const harmony = Float32Array.from(
    { length },
    (_, i) => wave(220, i) + wave(261.63, i) + wave(329.63, i),
  )
  const data = vocalScore({ voice, rhythm, bass, harmony })
  expect(data.bpm).toBe(120)
  const song = arrange({ ...data, title: '分轨练习', author: '自编' })
  expect(song.solo.totalSlots).toBe(32)
  expect(song.vocal.totalSlots).toBe(32)
  expect(song.solo.notes[0]?.rest).toBe(true)
  expect(song.vocal.notes[0]?.rest).toBe(false)
  expect(song.harmony[0]?.chords).toEqual(['Am', 'Am'])
  const note = song.solo.notes.find((n) => !n.rest)!
  expect(note.key.midi).toBe(69)
  const next = playNote(
    { mode: 'practice', index: note.index, heldBy: 'a' },
    'a',
    undefined,
    song.solo,
  )
  expect(next).toMatchObject({ index: note.index + 2 })
  expect(arrange(pack(unpack(song))).solo.notes.map((n) => n.rest)).toEqual(
    song.solo.notes.map((n) => n.rest),
  )
  expect(() => vocalScore({ voice: new Float32Array(800), rhythm, bass, harmony })).toThrow('人声')
})

test('录音伴奏不在预备拍提前发声，跟随速度、暂停和从头重开', async () => {
  const audio = {
    play: vi.fn(async () => {
      audio.paused = false
    }),
    pause: vi.fn(() => {
      audio.paused = true
    }),
    currentTime: 7,
    duration: 40,
    paused: true,
    playbackRate: 1,
  }
  const band = recordedBand(audio as unknown as HTMLAudioElement, 0.25)
  band.reset(8)
  band.schedule(1, 4, 0.25)
  expect(audio.play).not.toHaveBeenCalled()
  band.schedule(2, 8, 0.5)
  expect(audio.currentTime).toBe(2)
  expect(audio.playbackRate).toBe(0.5)
  await Promise.resolve()
  band.reset()
  expect(audio.paused).toBe(true)
  band.schedule(3, 0, 0.25)
  expect(audio.currentTime).toBe(0)
  expect(audio.playbackRate).toBe(1)
  band.switchBand(false)
  expect(audio.paused).toBe(true)
})
