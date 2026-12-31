import {
  articulationHints,
  classes,
} from '../../../electron/renderer/transcription/phrase/articulation'
import { vowelChanges } from '../../../electron/renderer/transcription/phrase/vowels'
import { centered } from '../../../electron/renderer/transcription/analysis/focus'
import { expect, it } from 'vitest'
import { traceVoice, type Measurements } from '../../../electron/renderer/transcription/trace'
import type { Phrasing } from '../../../src/library/score/phrasing'

// 只用独立的诊断信号。时间、音高和真正起声次数在生成前已知。
function probe(
  frequency: (ms: number) => number,
  attacks: number[],
  level: (ms: number) => number = () => 1,
): Measurements {
  let phase = 0
  const pcm = Int16Array.from({ length: 22050 }, (_, i) => {
    const t = i / 22.05
    const key = frequency(t)
    if (!key) return 0
    phase += (2 * Math.PI * 440 * 2 ** ((key - 69) / 12)) / 22050
    return Math.round(9000 * level(t) * Math.sin(phase))
  })
  const world = Int32Array.from({ length: 200 }, (_, i) => Math.round(100 * frequency(i * 5)))
  const swift = Float32Array.from({ length: 124 }, (_, j) => {
    const key = frequency(Math.floor(j / 2) * 16)
    return j % 2 ? (key ? 0.95 : 0.01) : key
  })
  const syllables = new Float32Array(51 * 3)
  for (let i = 0; i <= 50; i++) syllables[i * 3 + 2] = frequency(i * 20) ? 0.98 : 0
  for (const t of attacks) {
    syllables[Math.round(t / 20) * 3] = 0.88
    if (t > 60) syllables[(Math.round(t / 20) - 2) * 3 + 1] = 0.74
  }
  return { pcm, world, swift, syllables }
}
const held: Phrasing = [[0, 1000, 69, 78]]
const divided: Phrasing = [
  [0, 500, 69, 78],
  [500, 1000, 69, 78],
]

it('稳定同键不重复落键，真正收声后在同一音高重新起声要有两次', () => {
  const legato = probe(() => 69, [0])
  const repeated = probe(
    () => 69,
    [0, 500],
    (t) => (t > 430 && t < 485 ? 0.08 : 1),
  )
  expect(traceVoice(legato, divided).notes).toEqual(held)
  const actual = traceVoice(repeated, held).notes
  expect(actual.map((n) => n[2])).toEqual([69, 69])
  expect(Math.abs(actual[1]![0] - 490)).toBeLessThanOrEqual(22)
  expect(actual[0]![1]).toBeLessThanOrEqual(actual[1]![0])
})

it('整段被压成一个音时需要听到两个持续音，平滑滑音与颤音不拆键', () => {
  const step = probe((ms) => (ms < 500 ? 69 : 72), [0, 500])
  const changed = traceVoice(step, held).notes
  expect(changed.map((n) => n[2])).toEqual([69, 72])
  expect(Math.abs(changed[1]![0] - 500)).toBeLessThanOrEqual(20)
  for (const source of [
    probe((ms) => 69 + 0.68 * Math.sin(ms / 30), [0]),
    probe((ms) => 69 + Math.max(0, 1 - ms / 210) * 3, [0]),
    probe(
      (ms) => 69 - Math.max(0, ms - 720) / 56,
      [0],
      (t) => Math.min(1, (1000 - t) / 280),
    ),
  ]) {
    expect(traceVoice(source, held).notes.map((n) => n[2])).toEqual([69])
  }
})

it('忽略没有实际发声的假起音，补回原谱空档中的独立音并保留真实气口', () => {
  const sound = probe((t) => (t < 280 || (t >= 560 && t < 870) ? 69 : 0), [0, 400, 560])
  const input: Phrasing = [
    [0, 280, 69, 85],
    [350, 455, 83, 70],
  ]
  const actual = traceVoice(sound, input).notes
  expect(actual.map((v) => v[2])).toEqual([69, 69])
  expect(actual[0]![1]).toBeLessThanOrEqual(305)
  expect(Math.abs(actual[1]![0] - 560)).toBeLessThanOrEqual(25)
  expect(Math.abs(actual[1]![1] - 870)).toBeLessThanOrEqual(45)
})

it('稳定音高纠正半音和八度错误，证据冲突时不能整段转调', () => {
  for (const key of [57, 68, 70, 81]) {
    const input: Phrasing = [[0, 1000, key, 78]]
    expect(
      traceVoice(
        probe(() => 69, [0]),
        input,
      ).notes[0]![2],
    ).toBe(69)
  }
  const conflict = probe(() => 69, [0])
  conflict.world.fill(8100)
  expect(traceVoice(conflict, held)).toMatchObject({ notes: held, verified: false })
  expect(
    traceVoice(
      probe(() => 69, [0]),
      held,
    ).verified,
  ).toBe(true)
})

it('同音首尾之间的短静音不能吞掉再起音，不按固定拍点吸附', () => {
  const input: Phrasing = [
    [0, 362, 69, 76],
    [451, 1000, 69, 77],
  ]
  const source = probe((ms) => (ms > 362 && ms < 451 ? 0 : 69), [0])
  const actual = traceVoice(source, input).notes
  expect(actual).toEqual(input)
  expect(source.pcm.length).toBe(22050)
})

it('不完整测量、无可靠人声都不生成替换谱', () => {
  const source = probe(() => 0, [])
  expect(() => traceVoice({ ...source, world: source.world.slice(1) }, held)).toThrow()
  expect(() => traceVoice({ ...source, syllables: Float32Array.of(NaN) }, held)).toThrow()
  expect(() => traceVoice(source, held)).toThrow()
})

it('两个稳定音之间即使没有辅音也保留换音，渐滑与短颤音不补键', () => {
  const fixed = traceVoice(
    probe((t) => (t < 500 ? 69 : 72), [0]),
    held,
  ).notes
  expect(fixed.map((n) => n[2])).toEqual([69, 72])
  expect(Math.abs(fixed[1]![0] - 500)).toBeLessThanOrEqual(10)
  for (const signal of [
    probe((t) => 69 + 3 * Math.min(1, Math.max(0, (t - 300) / 400)), [0]),
    probe((t) => (t > 315 && t < 410 ? 72 : 69), [0]),
    probe(
      (t) => (t > 530 ? 72 : 69),
      [0],
      (t) => (t > 530 ? 0.12 : 1),
    ),
  ]) {
    expect(traceVoice(signal, held).notes).toHaveLength(1)
  }
})

it('保留同音的第二个起音，持续发声才接上相邻音之间的细小空隙', () => {
  const score: Phrasing = [
    [0, 468, 69, 74],
    [500, 1000, 69, 77],
  ]
  const steady = traceVoice(
    probe(() => 69, [0, 500]),
    score,
  ).notes
  expect(steady).toEqual([
    [0, 500, 69, 74],
    [500, 1000, 69, 77],
  ])
  const silence = probe((t) => (t >= 468 && t < 500 ? 0 : 69), [0, 500])
  expect(traceVoice(silence, score).notes[0]![1]).toBe(468)
  expect(score[0]![1]).toBe(468)
})

it('谱包络变化和收起音共同支持连唱换字，等比变响和保持同一元音不拆分', () => {
  const sung = probe(() => 69, [0, 500])
  sung.syllables[75] = 0.51
  sung.syllables[70] = 0.6
  const mel = Float32Array.from(
    { length: 51 * 80 },
    (_, i) => -45 + (i % 80 > 42 ? 5 : -5) + (i >= 25 * 80 ? 7 : 0),
  )
  sung.changes = vowelChanges(mel, sung.syllables)
  expect(sung.changes[25]).toBe(0)
  expect(traceVoice(sung, held).notes).toEqual(held)
  for (let i = 25 * 80; i < mel.length; i++) mel[i]! += i % 80 > 42 ? -16 : 16
  sung.changes = vowelChanges(mel, sung.syllables)
  expect(sung.changes[25]).toBe(1)
  expect(traceVoice(sung, held).notes.map((n) => n[2])).toEqual([69, 69])
  sung.syllables[75] = 0
  expect(traceVoice(sung, held).notes).toEqual(held)
})

it('中央声像在短句中变弱时保留原声里唱稳的短音，单侧信号不当成整首主唱位置', () => {
  const voice = probe((t) => (t < 350 || t >= 625 ? 69 : 71), [0, 630])
  const energy = Float32Array.from({ length: 600 }, (_, k) => {
    const weak = k >= 210 && k < 375
    return k % 3 === 0 ? 1 : k % 3 === 1 ? (weak ? 1 : 0.01) : weak ? 0.01 : 0.95
  })
  const swift = voice.swift.slice()
  swift.fill(0, 44, 78)
  voice.direct = { energy, swift }
  const notes: Phrasing = [
    [0, 350, 69, 76],
    [350, 625, 71, 75],
    [625, 1000, 69, 76],
  ]
  expect(traceVoice(voice, notes).notes.map((n) => n[2])).toEqual([69, 71, 69])
  expect(centered(voice.pcm, voice.pcm, notes)).toBe(false)
  expect(centered(voice.pcm, new Int16Array(voice.pcm.length), notes)).toBe(false)
  expect(() =>
    traceVoice({ ...voice, direct: { energy: energy.slice(1), swift } }, notes),
  ).toThrow()
  expect(() => traceVoice({ ...voice, changes: Uint8Array.of(2) }, notes)).toThrow()
})

it('同音间隔很短，仍要保留有声学变化的两次落键', () => {
  const two: Phrasing = [
    [0, 480, 69, 90],
    [488, 800, 69, 82],
  ]
  const data = probe(
    (t) => (t < 805 ? 69 + 0.22 * Math.sin(t / 75) : 0),
    [0],
    (t) => 0.86 + 0.09 * Math.cos(t / 60),
  )
  expect(traceVoice(data, two).notes.map((n) => n[0])).toEqual([0, 488])
})

it('纠正错键后持续的同音只起一次，原声重新发音仍保留两次', () => {
  const input: Phrasing = [
    [0, 500, 69, 78],
    [500, 1000, 71, 78],
  ]
  const steady = traceVoice(
    probe(() => 69, [0]),
    input,
  ).notes
  expect(steady).toEqual(held)
  const twice = traceVoice(
    probe(() => 69, [0, 500]),
    input,
  ).notes
  expect(twice.map((n) => n[2])).toEqual([69, 69])
  expect(input[1]![2]).toBe(71)
})
it('足够稳定的半音台阶保留换键，慢滑过半音和周期性摆动不拆', () => {
  for (const key of [68, 70]) {
    const stepped = traceVoice(
      probe((t) => (t < 500 ? 69 : key), [0]),
      held,
    ).notes
    expect(stepped.map((n) => n[2])).toEqual([69, key])
    expect(Math.abs(stepped[1]![0] - 500)).toBeLessThanOrEqual(10)
    const slide = traceVoice(
      probe((t) => 69 + (key - 69) * Math.max(0, Math.min(1, (t - 380) / 240)), [0]),
      held,
    ).notes
    expect(slide).toHaveLength(1)
  }
})

it('稳定长音仅有起音模型误报，没有收声或频谱变化时不能多按一次', () => {
  const falsePeak = probe(() => 69, [0, 500])
  falsePeak.syllables[70] = 0
  expect(traceVoice(falsePeak, held).notes).toEqual(held)
  // 初稿本身错键时，也不能让单个误报起声绕过同键保护。
  expect(traceVoice(falsePeak, [[0, 1000, 71, 78]]).notes).toEqual(held)
})

it('前短后长的连唱先找起声再逐段纠音，不能把前音也改成较长的后音', () => {
  const fixed = traceVoice(
    probe((t) => (t < 320 ? 69 : 71), [0, 320]),
    held,
  ).notes
  expect(fixed.map((n) => n[2])).toEqual([69, 71])
})

// 额外观测只表示发音是否发生变化。两种情况都经过相同的基频和音量测量。
const adjacent: Phrasing = [
  [0, 488, 69, 78],
  [500, 1000, 69, 78],
]
function phoneHint(changed: (frame: number) => boolean) {
  const phones = new Float32Array(51 * classes)
  for (let i = 0; i < 51; i++) {
    const value = changed(i) ? 0.01 : 0.99
    phones[classes * i] = value
    phones[classes * i + 1] = 1 - value
  }
  return articulationHints(phones)
}

function articulationAt(data: Measurements, value: number) {
  data.articulation = new Uint8Array(51)
  data.articulation[25] = value
  return data
}

it('元音轻微颤动时接上被初稿拆开的同键，不能盖过新字和强起音', () => {
  const singing = probe(
    (t) => 69 + 0.31 * Math.sin(t / 60),
    [0],
    (t) => 0.87 + 0.085 * Math.sin(t / 62),
  )
  singing.syllables[75] = 0.13
  singing.syllables[70] = 0.2
  expect(traceVoice(articulationAt(singing, 1), adjacent).notes).toEqual(held)
  expect(traceVoice(articulationAt(singing, 2), adjacent).notes).toHaveLength(2)
  singing.syllables[75] = 0.68
  expect(traceVoice(articulationAt(singing, 1), adjacent).notes).toHaveLength(2)
  expect(adjacent[0]![1]).toBe(488)
})

it('同一元音的真实停顿、短促连击、原声和中央声部冲突都不合并', () => {
  const silent = probe((ms) => (ms >= 478 && ms < 501 ? 0 : 69), [0])
  silent.syllables[75] = 0.12
  expect(traceVoice(articulationAt(silent, 1), adjacent).notes).toEqual(adjacent)
  const short = articulationAt(
    probe(() => 69, [0]),
    1,
  )
  short.syllables[75] = 0.12
  expect(
    traceVoice(short, [
      [400, 490, 69, 73],
      [500, 600, 69, 72],
    ]).notes,
  ).toHaveLength(2)
  short.direct = {
    swift: probe(() => 73, []).swift,
    energy: new Float32Array(600).fill(0.5),
  }
  expect(traceVoice(short, adjacent).notes).toHaveLength(2)
})

it('同音连唱必须有起声、收声或音量回落及发音改变的共同支持才补键', () => {
  const vocal = probe(() => 69, [0])
  vocal.syllables[75] = 0.36
  vocal.syllables[70] = 0.44
  for (const v of [0, 1]) expect(traceVoice(articulationAt(vocal, v), held).notes).toEqual(held)
  const notes = traceVoice(articulationAt(vocal, 2), held).notes
  expect(notes.map((n) => n.slice(0, 3))).toEqual([
    [0, 490, 69],
    [490, 1000, 69],
  ])
  vocal.syllables[70] = 0
  expect(traceVoice(vocal, held).notes).toEqual(held)
  vocal.syllables[70] = 0.68
  vocal.syllables[75] = 0
  expect(traceVoice(vocal, held).notes).toEqual(held)
})

it('发音观测缺帧或超出约定范围时拒绝整首复核', () => {
  const vocal = probe(() => 69, [0])
  expect(() => traceVoice(articulationAt(vocal, 3), held)).toThrow('人声测量不完整')
  expect(() => traceVoice({ ...vocal, articulation: new Uint8Array(50) }, held)).toThrow(
    '人声测量不完整',
  )
})

it('一次孤立音素变化不能在无起声和收声的长音中保护两个伪边界', () => {
  const singing = probe(() => 69, [0])
  singing.articulation = phoneHint((i) => i === 25)
  const draft: Phrasing = [
    [0, 440, 69, 78],
    [440, 560, 69, 78],
    [560, 1000, 69, 78],
  ]
  expect(traceVoice(singing, draft).notes).toEqual(held)
  singing.direct = { swift: singing.swift.slice(), energy: new Float32Array(600).fill(1) }
  expect(traceVoice(singing, draft).notes).toEqual(held)
})

it('音高窗覆盖了短暂闭合，也必须保留原声中同键重新起音', () => {
  const singing = articulationAt(
    probe(
      () => 69,
      [0],
      (t) => (t >= 488 && t < 500 ? 0 : 1),
    ),
    1,
  )
  singing.syllables[75] = 0.14
  singing.syllables[70] = 0.29
  expect(traceVoice(singing, adjacent).notes).toEqual(adjacent)
})

it('复核被一个长音盖住的真实换气，前音止于气口，轻重两种再起声均保留', () => {
  for (const strength of [0.36, 0.88])
    for (const off of [410, 440]) {
      const vocal = probe((ms) => (ms >= off && ms < 500 ? 0 : 69), [0, 500])
      vocal.syllables[75] = strength
      vocal.articulation = phoneHint((i) => i >= 25)
      const found = traceVoice(vocal, held).notes
      expect(found.map((n) => n[2])).toEqual([69, 69])
      expect(Math.abs(found[0]![1] - off)).toBeLessThanOrEqual(8)
      expect(Math.abs(found[1]![0] - 500)).toBeLessThanOrEqual(10)
    }
})

it('延音里初稿提前多切了一刀，不影响随后的真实再起声', () => {
  const vocal = probe((t) => (t >= 585 && t < 600 ? 0 : 69), [0, 600])
  vocal.syllables[75] = 0.13
  vocal.articulation = phoneHint((i) => i >= 30)
  const a = traceVoice(vocal, held).notes
  const b = traceVoice(vocal, adjacent).notes
  expect(a).toHaveLength(2)
  expect(b).toEqual(a)
  expect(Math.abs(b[1]![0] - 600)).toBeLessThanOrEqual(12)
})

it('同一个元音里有两段唱稳的音高，不能提前合并还要逐段纠正的同键初稿', () => {
  for (const [time, length, delta] of [
    [560, 120, 2],
    [500, 160, 1],
    [560, 120, -2],
  ] as const) {
    const pitch = (t: number) => 69 + delta * Math.min(1, Math.max(0, (t - time) / length))
    const vocal = articulationAt(probe(pitch, [0]), 1)
    vocal.syllables[75] = 0.13
    vocal.syllables[70] = 0.2
    expect(traceVoice(vocal, adjacent).notes.map((n) => n[2])).toEqual([69, 69 + delta])
  }
})

it('初稿落在静音里时，等到真正的再起声，不能用旧起点的低谷挡住对齐', () => {
  for (const t of [560, 580, 600]) {
    const vocal = probe((x) => (x >= 485 && x < t ? 0 : 69), [0, t])
    vocal.syllables[75] = 0.13
    const notes = traceVoice(vocal, adjacent).notes
    expect(notes).toHaveLength(2)
    expect(Math.abs(notes[1]![0] - t)).toBeLessThanOrEqual(12)
    expect(Math.abs(notes[0]![1] - 485)).toBeLessThanOrEqual(8)
  }
})

it('初稿键位错误也能补回同音再起声，不能把纠音本身当作触键', () => {
  for (const key of [57, 68, 70, 81]) {
    const vocal = articulationAt(
      probe((t) => (t >= 410 && t < 500 ? 0 : 69), [0, 500]),
      2,
    )
    vocal.syllables[75] = 0.36
    expect(traceVoice(vocal, [[0, 1000, key, 79]]).notes.map((n) => n[2])).toEqual([69, 69])
    const flat = articulationAt(
      probe(() => 69, [0]),
      2,
    )
    flat.syllables[75] = 0.36
    expect(traceVoice(flat, [[0, 1000, key, 79]]).notes.map((n) => n[2])).toEqual([69])
  }
})

it('低音再起时即使音素模型没有给出字头，清晰的停唱和两侧同键也要保留', () => {
  const low: Phrasing = [[0, 1000, 45, 73]]
  for (const time of [50, 80, 150, 240]) {
    const vocal = probe((t) => (t >= 500 - time && t < 500 ? 0 : 45), [])
    const notes = traceVoice(vocal, low).notes
    expect(notes.map((n) => n[2])).toEqual([45, 45])
    expect(Math.abs(notes[0]![1] - (500 - time))).toBeLessThanOrEqual(7)
    expect(Math.abs(notes[1]![0] - 500)).toBeLessThanOrEqual(7)
  }
  const interrupted = probe((t) => (t >= 410 && t < 500 ? 0 : 45), [])
  interrupted.direct = { energy: new Float32Array(600).fill(1), swift: probe(() => 48, []).swift }
  expect(traceVoice(interrupted, low).notes).toHaveLength(1)
  for (const volume of [0, 0.012, 0.22]) {
    const duration = volume ? 100 : 25
    const vocal = probe(
      () => 45,
      [],
      (t) => (t >= 500 - duration && t < 500 ? volume : 1),
    )
    expect(traceVoice(vocal, low).notes).toEqual(low)
  }
})

it('同音低声区两路基频持续一致才可替代少量强帧，不能放宽短促或冲突的信号', () => {
  const voice = probe((t) => (t >= 400 && t < 500 ? 0 : 50), [])
  for (let j = 1; j < voice.swift.length; j += 2) voice.swift[j] = 0.54
  const input: Phrasing = [[0, 1000, 50, 75]]
  const found = traceVoice(voice, input)
  expect(found.verified).toBe(true)
  expect(found.notes.map((n) => n[2])).toEqual([50, 50])
  const partial = { ...voice, world: voice.world.slice() }
  partial.world.fill(0, 22)
  expect(traceVoice(partial, input).verified).toBe(false)
  const conflict = { ...voice, world: voice.world.map((v) => (v ? v + 42 : 0)) }
  expect(traceVoice(conflict, input).verified).toBe(false)
})

it('只依靠低置信长段时，不得用第一段的证据删除后面有分歧的初稿', () => {
  const voice = probe((t) => (t < 205 ? 50 : 52), [])
  for (let j = 1; j < voice.swift.length; j += 2) voice.swift[j] = 0.54
  voice.world.fill(6400, 41)
  const notes: Phrasing = [
    [0, 205, 50, 79],
    [220, 320, 52, 72],
    [330, 430, 52, 71],
    [440, 540, 52, 77],
  ]
  expect(traceVoice(voice, notes)).toMatchObject({ verified: false, notes })
})

it('原声静音重起不凭远处和声或半段中央声部增加触键', () => {
  const voice = probe((t) => (t >= 400 && t < 500 ? 0 : 50), [])
  const input: Phrasing = [[0, 1000, 50, 78]]
  const room = Float32Array.from({ length: 600 }, (_, i) => (i % 3 === 2 ? 0.001 : 0.5))
  const direct = { swift: voice.swift.slice(), energy: room }
  expect(traceVoice({ ...voice, direct }, input).notes).toEqual(input)
  direct.energy.fill(0.5)
  direct.swift = probe((t) => (t >= 560 ? 53 : 50), []).swift.slice()
  expect(traceVoice({ ...voice, direct }, input).notes).toEqual(input)
  direct.swift = voice.swift.slice()
  for (let j = 1; j < voice.swift.length; j += 2) {
    voice.swift[j] = 0.54
    direct.swift[j] = 0.54
  }
  expect(traceVoice({ ...voice, direct }, input).notes).toHaveLength(2)
  const wrong: Phrasing = [[0, 1000, 51, 78]]
  expect(traceVoice({ ...voice, direct }, wrong)).toMatchObject({ verified: false, notes: wrong })
})

it('初稿连错整段键位时用停唱两边的实唱分别核对，不能把静音当作音高分歧', () => {
  const vocal = probe((t) => (t >= 240 && t < 500 ? 0 : 50), [])
  const input: Phrasing = [[0, 1000, 53, 78]]
  expect(traceVoice(vocal, input).notes.map((n) => n[2])).toEqual([50, 50])
  expect(input[0]![2]).toBe(53)
})

it('谱外唱稳或只在停唱一侧唱稳，都不能让两路分歧的低置信片段补键', () => {
  for (const idx of [47, 121]) {
    const vocal = probe((t) => (t < 235 ? 49 : t >= 550 && t < 625 ? 0 : 50), [])
    for (let j = 1; j < vocal.swift.length; j += 2) vocal.swift[j] = 0.54
    for (let j = idx; j < vocal.world.length; j++) if (vocal.world[j]) vocal.world[j]! += 50
    const draft: Phrasing = [[240, 1000, 50, 70]]
    expect(traceVoice(vocal, draft)).toMatchObject({ notes: draft, verified: false })
  }
})
