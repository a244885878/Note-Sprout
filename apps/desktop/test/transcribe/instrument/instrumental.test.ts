import { expect, test } from 'vitest'
import { pack, unpack } from '../../../../../tools/converter/src/score'
import { buildSong, copyTitle } from '../../../src/importer/files/definition'
import { recommendScore } from '../../../src/piano/tones/recommendation'
import {
  principal,
  isolatedInstrument,
  instrumentalTempo,
  excludeBackingJumps,
} from '../../../src/transcribe/instrument/principal'
import {
  bowChange,
  renewedTone,
  repeatedBows,
  semitoneSteps,
  shortTurn,
} from '../../../src/transcribe/instrument/instrumentLegato'
import { instrumentalScore } from '../../../src/transcribe/pipeline/vocalScore'

test('器乐主奏两句间的弱低音留给伴奏，保留同声像跳进、真实低声部和独奏', () => {
  const mix = new Float32Array(8 * 8000).fill(0.2)
  const focus = mix.slice()
  const notes = Array.from({ length: 9 }, (_, i) => ({
    start: i * 0.4,
    end: i * 0.4 + 0.25,
    midi: 60 + (i % 3),
    velocity: 76,
  }))
  const low = notes[4]!
  low.midi = 45
  low.velocity = 57
  expect(excludeBackingJumps(notes, mix, mix)).toBe(notes)
  expect(excludeBackingJumps(notes, focus, mix)).toEqual(notes)
  focus.fill(0.055, low.start * 8000, low.end * 8000)
  expect(excludeBackingJumps(notes, focus, mix)).toEqual(notes.filter((n) => n !== low))
  // 首尾缺少衔接证据，不能用一侧的高音区替另一侧选主奏。
  expect(excludeBackingJumps(notes.slice(4), focus, mix)).toEqual(notes.slice(4))
  low.velocity = 78
  expect(excludeBackingJumps(notes, focus, mix)).toEqual(notes)
  low.velocity = 57
  low.end = low.start + 0.54
  notes[5]!.start = low.end
  expect(excludeBackingJumps(notes, focus, mix)).toEqual(notes)
  low.end = low.start + 0.25
  const phrase = notes.map((n, i) => (i >= 2 && i <= 6 ? { ...n, midi: 47 + (i % 3) } : n))
  expect(excludeBackingJumps(phrase, focus, mix)).toEqual(phrase)
  expect(excludeBackingJumps(notes, focus.fill(0.055), mix)).toEqual(notes)
})

test('主奏在长过门休止时，保留远处的多声部伴奏，保护连贯的弱奏和同声像跳进', () => {
  // 连续主线中插入 4 秒低电平的宽声像片段。
  const mix = new Float32Array(20 * 8000).fill(0.2)
  const focus = mix.slice()
  const notes = Array.from({ length: 40 }, (_, i) => ({
    start: i / 2,
    end: i / 2 + 0.45,
    midi: 60 + (i % 4),
    velocity: 74,
  }))
  for (const start of [0, 14, 32]) {
    const end = start + 8
    const polyphonic = notes.map((note, i) =>
      i >= start && i < end ? { ...note, midi: i % 2 ? 70 : 46 } : note,
    )
    const outside = polyphonic.filter((_, i) => i < start || i >= end)
    focus.fill(0.2)
    focus.fill(0.04, start * 4000, end * 4000)
    expect(excludeBackingJumps(polyphonic, focus, mix)).toEqual(outside)
    expect(excludeBackingJumps(notes, focus, mix)).toEqual(notes)
    // 同一声像的弱奏，以及缺乏稳定主奏参照的宽声场，不删音。
    const soft = mix.slice()
    soft.fill(0.04, (start + 3) * 4000, (start + 4) * 4000)
    expect(excludeBackingJumps(polyphonic, focus, soft)).toEqual(polyphonic)
    soft.fill(0.045, start * 4000, end * 4000)
    expect(excludeBackingJumps(polyphonic, focus, soft)).toEqual(polyphonic)
    expect(excludeBackingJumps(polyphonic, focus.fill(0.04), mix)).toEqual(polyphonic)
  }
})

test('只有前后音高稳定且音量出现明显凹口，才把连奏拆为两次', () => {
  const strength = new Float32Array(32).fill(1)
  const pitch = Float32Array.from({ length: 50 }, (_, i) => (i % 2 ? 0.9 : 60))
  const onset = (t: number) => (t === 14 ? 0.8 : 0)
  const change = () => renewedTone(14, 39, 256 / 22050, onset, strength, pitch)
  expect(change()).toBe(false)
  strength[13] = 0.4
  expect(change()).toBe(true)
  pitch.fill(0, 0, 16)
  expect(change()).toBe(false)
  for (let i = 0; i < 16; i += 2) {
    pitch[i] = 60
    pitch[i + 1] = 0.9
  }
  pitch.fill(0, 22)
  expect(change()).toBe(false)
})

test('长音复核保留有收声和重新起振的同键，不追随揉弦、宽峰和换键前的尾音', () => {
  const hop = 256 / 22050
  const note = { start: 0, end: 72 * hop, midi: 60 }
  const level = new Float32Array(72).fill(0.6)
  const pitch = Float32Array.from({ length: 108 }, (_, i) => (i % 2 ? 0.9 : 60))
  const attacks = new Float32Array(72)
  const changes = () =>
    repeatedBows(note, hop, (t, k) => (k === 39 ? attacks[t]! : 0), level, pitch)
  for (const at of [20, 44, 64]) attacks[at] = 0.72
  expect(changes()).toEqual([])
  for (const at of [20, 44, 64]) level[at - 2] = 0.2
  expect(changes()).toEqual([19, 43])
  attacks.fill(0.68, 14, 20)
  expect(changes()).toEqual([43])
  // 保持能量起伏，但换气后已转到另一音高。
  for (let i = 66; i < pitch.length; i += 2) pitch[i] = 62
  expect(changes()).toEqual([])
})

test('长音中的短转音要有独立起音、原键让位和稳定回落，滑音及重叠的第二声部不切键', () => {
  const hop = 256 / 22050
  const note = { start: 0, end: 64 * hop, midi: 60 }
  const pitch = new Float32Array(96)
  function candidate(delta: number, remaining = 0.1, attack = 0.75, returnPitch = 60) {
    for (let i = 0; i < pitch.length; i += 2) {
      const frame = Math.round((i * 0.008) / hop)
      pitch[i] = frame < 20 ? 60 : frame < 31 ? 60 + delta : returnPitch
      pitch[i + 1] = 0.9
    }
    return shortTurn(
      note,
      hop,
      (t, k) => (t === 20 && k === 39 + delta ? attack : 0),
      (t, k) => (t >= 20 && t < 31 ? (k === 39 ? remaining : 0.7) : k === 39 ? 0.7 : 0),
      pitch,
    )
  }
  expect(candidate(2)).toMatchObject({ first: 19, midi: 62 })
  expect(candidate(-2)?.last).toBeGreaterThanOrEqual(28)
  expect(candidate(1)).toBeUndefined()
  expect(candidate(2, 0.68)).toBeUndefined()
  expect(candidate(2, 0.1, 0.34)).toBeUndefined()
  expect(candidate(2, 0.1, 0.75, 61)).toBeUndefined()
})

test('换弓起音撞上上一键的尾音时，保留随后站稳的换键', () => {
  const hop = 256 / 22050
  const pitch = Float32Array.from({ length: 96 }, (_, i) => (i % 2 ? 0.9 : i < 38 ? 62 : 60))
  const key = (onset: number, strength = 0.75) =>
    bowChange(62, 60, 18, onset, 26, hop, (t, k) => (t === 18 && k === 39 ? strength : 0), pitch)
  // 旧键仍在响，过早的峰值不能让下一键倒退到旧键起点之前。
  expect(key(16)).toBe(24)
  expect(key(24)).toBeUndefined()
  // 两个峰近乎同时、基频也已向下移动，才由新键接管。
  for (let i = 22; i < 38; i += 2) pitch[i] = 61
  expect(key(24)).toBe(18)
  expect(key(24, 0.2)).toBeUndefined()
  for (let i = 22; i < 38; i += 2) pitch[i] = 63
  expect(key(24)).toBeUndefined()
  pitch.fill(0, 38)
  expect(key(16)).toBeUndefined()
})

test('有两个独立起音的常用半音不被当成滑音抹掉', () => {
  const short = { midi: 60, start: 0.1, end: 0.23 }
  const next = { midi: 61, start: 0.23, end: 0.61 }
  const phrase = Array.from({ length: 3 }, (_, i) => ({ midi: 60, start: 1 + i, end: 1.4 + i }))
  const pitch = Float32Array.from({ length: 90 }, (_, i) => (i % 2 ? 0.95 : 60))
  function two(level: number) {
    return semitoneSteps(
      phrase,
      256 / 22050,
      (_, k) => (k === 39 ? 0.85 : level),
      pitch,
    )(short, next)
  }
  expect(two(0.7)).toBe(true)
  expect(two(0.1)).toBe(false)
  expect(semitoneSteps([], 256 / 22050, () => 0.95, pitch)(short, next)).toBe(false)
  pitch.fill(0)
  expect(two(0.7)).toBe(false)
})

test('只有明确的独立前景停奏且声像也偏离时才排除短促串音', () => {
  const mix = new Float32Array(16 * 8000).fill(0.2)
  const focus = mix.slice()
  const front = mix.slice()
  const notes = Array.from({ length: 32 }, (_, i) => ({
    start: i / 2,
    end: i / 2 + 0.3,
    midi: 60,
    velocity: 80,
  }))
  front.fill(0, 8 * 8000, 8.5 * 8000)
  expect(excludeBackingJumps(notes, focus, mix, front)).toEqual(notes)
  focus.fill(0.09, 8 * 8000, 8.5 * 8000)
  expect(excludeBackingJumps(notes, focus, mix, front)).toEqual(notes.filter((_, i) => i !== 16))
  expect(excludeBackingJumps(notes, focus, mix, front.fill(0))).toEqual(notes)
  expect(excludeBackingJumps(notes, focus, mix)).toEqual(notes)
})

function evidence() {
  // 模拟两种模型各自时间轴上的置信度，不依赖真实歌曲或下载模型。
  const pcm = new Float32Array(16000).fill(0.05)
  const detected = Float32Array.from({ length: 250 }, (_, i) => (i % 2 ? 0.97 : 60))
  const frames = 172
  const key = 60 - 21
  const map = new Uint8Array(2 * frames * 88)
  for (let i = 0; i < frames; i++) map[i * 88 + key] = 233
  const hit = (frame: number, strength: number) => {
    map[88 * (frames + frame) + key] = strength
  }
  return { pcm, detected, map, hit }
}

test('分轨先确认长音属于主奏，再区分换气，短暂偏离中央的第一击保留', () => {
  const hop = 256 / 22050
  const frames = 52 * 26
  const at = 52 * 10
  const sample = (i: number) => Math.round(i * hop * 8000)
  const mix = new Float32Array(sample(frames)).fill(0.1)
  const focus = mix.slice()
  const foreground = mix.slice()
  const detected = new Float32Array(Math.ceil((frames * hop) / 0.016) * 2)
  const map = new Uint8Array(frames * 88 * 2)
  const key = (i: number) => (Math.floor(i / 52) % 2 ? 65 : 60)
  for (let i = 0; i < frames; i++) map[i * 88 + key(i) - 21] = 230
  for (let i = 0; i < detected.length / 2; i++) {
    detected[2 * i] = key((i * 0.016) / hop) + 0.26
    detected[2 * i + 1] = 0.92
  }
  foreground.fill(0, sample(at - 3), sample(at + 18))
  focus.fill(0.04, sample(at - 3), sample(at + 18))
  focus.fill(0.005, sample(at + 17), sample(at + 20))
  map[(frames + at + 20) * 88 + 39] = 210
  const { notes, flexible } = principal(focus, map, detected, { mix, foreground })
  expect(flexible).toBe(true)
  expect(notes.slice(9, 13).map((n) => n.midi)).toEqual([65, 60, 60, 65])
  expect(notes[10]!.end).toBe(notes[11]!.start)
  expect(notes[11]!.velocity).toBeGreaterThan(notes[10]!.velocity)
  expect(excludeBackingJumps(notes, focus, mix, foreground)).not.toContain(notes[10])
})

test('持续音不因瞬时八度抖动、弱起音峰而断开，两种模型的时间轴分别换算', () => {
  const { pcm, detected, map, hit } = evidence()
  detected[80] = 72
  hit(43, 122)
  const result = principal(pcm, map, detected)
  expect(result.distinct).toBe(true)
  expect(result.notes).toHaveLength(1)
  expect(result.notes[0]?.midi).toBe(60)
  expect(result.notes[0]?.end).toBeCloseTo(2, 2)
  hit(86, 231)
  const replay = principal(pcm, map, detected)
  expect(replay.notes).toHaveLength(2)
  expect(replay.notes[1]?.start).toBeCloseTo(1, 1)
  expect(replay.notes[0]?.end).toBe(replay.notes[1]?.start)
})

function sustainedKey() {
  const data = evidence()
  const { pcm } = data
  const frame = 86
  const time = (frame * 256) / 22050
  const at = Math.round(time * 8000)
  // 单频分析信号。保持音量连续，后半段反相，模拟余音与第二击相消。
  const omega = (2 * Math.PI * 440 * 2 ** ((60 - 69) / 12)) / 8000
  for (let i = 0; i < pcm.length; i++)
    pcm[i] = (0.1 - 0.04 * (i / pcm.length)) * Math.cos(omega * i)
  function reversePhase() {
    for (let i = at; i < pcm.length; i++) pcm[i] = -pcm[i]!
  }
  return { ...data, frame, time, reversePhase }
}

test('同键起音被余音盖住时检查重新起振，渐弱、滑音和其他声部的强拍不能多切一键', () => {
  const { pcm, detected, map, hit, frame, time, reversePhase } = sustainedKey()
  hit(frame, 150)
  const line = () => principal(pcm, map, detected).notes
  expect(line()).toHaveLength(1)
  reversePhase()
  const repeated = line()
  expect(repeated.map((n) => n.midi)).toEqual([60, 60])
  expect(repeated[1]?.start).toBeCloseTo(time, 5)
  expect(repeated[0]?.end).toBe(repeated[1]?.start)

  const other = map.length / 2 + frame * 88 + 7
  map[other] = 250
  expect(line()).toHaveLength(1)
  map[other] = 0
  const sliding = detected.map((v, i) => (i % 2 ? v : v + 0.25))
  expect(principal(pcm, map, sliding).notes).toHaveLength(1)
  detected.fill(0, 2 * 63, 2 * 69)
  expect(line()).toHaveLength(1)
})

test('伴奏瞬态过后又回到原相位时保留整条长音', () => {
  const { pcm, detected, map, hit, frame, time } = sustainedKey()
  const at = Math.round(time * 8000)
  hit(frame, 150)
  for (let i = at; i < at + 96; i++) pcm[i] = -pcm[i]!
  expect(principal(pcm, map, detected).notes).toHaveLength(1)
})

test('同键候选旁有强起音时保留强起音的原始时刻', () => {
  const { pcm, detected, map, hit, frame, reversePhase } = sustainedKey()
  reversePhase()
  hit(frame + 3, 220)
  const expected = principal(pcm, map, detected).notes
  expect(expected).toHaveLength(2)
  hit(frame, 150)
  expect(principal(pcm, map, detected).notes).toEqual(expected)
})

test('保留真实的休止，只有多音证据时不自动认定为清晰主奏', () => {
  const { pcm, detected, map } = evidence()
  pcm.fill(0, 6400, 9600)
  detected.fill(0, 100, 150)
  map.fill(0, 69 * 88, 103 * 88)
  const { notes } = principal(pcm, map, detected)
  expect(notes).toHaveLength(2)
  expect(notes[0]?.end).toBeCloseTo(0.8, 1)
  expect(notes[1]?.start).toBeCloseTo(1.2, 1)
  expect(principal(pcm, map, detected.fill(0)).distinct).toBe(false)
  expect(principal(pcm, map.fill(0), detected).notes).toEqual([])
})

test('单旋律跳过乐队录音，有独立低音或持续第二声部时保留乐队', () => {
  const { pcm, map } = evidence()
  const silence = new Float32Array(pcm.length)
  expect(isolatedInstrument(pcm, silence, silence, map)).toBe(true)
  expect(isolatedInstrument(pcm, silence, pcm, map)).toBe(false)
  for (let i = 0; i < map.length / 2; i += 88) map[i + 12] = 200
  expect(isolatedInstrument(pcm, silence, silence, map)).toBe(false)
})

test('合奏没有鼓时，不把鼓轨中很弱的周期噪声当速度', () => {
  const pcm = new Float32Array(80000)
  const drums = new Float32Array(pcm.length)
  for (let frame = 0; frame < pcm.length; frame += 4000) pcm.fill(0.1, frame, frame + 80)
  for (let frame = 0; frame < drums.length; frame += 6000) drums.fill(0.0001, frame, frame + 80)
  expect(instrumentalTempo(pcm, drums, [])).toBe(120)
  expect(
    instrumentalTempo(
      pcm,
      drums.map((sample) => sample * 1000),
      [],
    ),
  ).toBe(80)
})

test('器乐主奏保留起止毫秒与力度，进出转谱工具不触发人声旧谱升级', () => {
  const samples = new Float32Array(32000)
  const stems = { bass: samples, rhythm: samples, harmony: samples, voice: samples }
  const sheet = instrumentalScore(stems, 120, [
    { start: 0.082, end: 0.91, midi: 60, velocity: 58 },
    { start: 1.24, end: 3.54, midi: 60, velocity: 75 },
  ])
  const data = {
    format: 'JSON' as const,
    sheet,
    title: '器乐测试',
    author: '本地',
    backing: true,
  }
  const song = buildSong(data)
  expect(sheet.instrumentalAnalysis).toBe('lead-3')
  expect(song.legacyVoice).toBe(false)
  expect(song.legacyInstrumental).toBe(false)
  const previous = { ...data, sheet: { ...sheet, instrumentalAnalysis: undefined } }
  expect(buildSong(previous).legacyInstrumental).toBe(true)
  expect(buildSong({ ...previous, backing: false }).legacyInstrumental).toBe(false)
  const manual = { ...previous.sheet, title: '校对' }
  expect(buildSong({ ...previous, sheet: manual }).legacyInstrumental).toBe(false)
  expect(song.solo.instrumental).toBe(true)
  expect(recommendScore(song.solo).reason).not.toContain('人声')
  const saved = pack(unpack(song))
  expect(saved.instrumental).toBe(true)
  expect(saved.phrasing).toEqual([
    [82, 910, 60, 58],
    [1240, 3540, 60, 75],
  ])
  expect(saved.expression).toBeUndefined()
})

test('重新识别保留旧曲名，副本避开规范化重名且不会截断表情', () => {
  expect(copyTitle('练习', ['练习'])).toBe('练习 · 新谱')
  expect(copyTitle('练习', ['《练习》·新谱', '练习 · 新谱 ２'])).toBe('练习 · 新谱 3')
  const base = '音'.repeat(25)
  expect(copyTitle(base + '🌱', [])).toBe(base + ' · 新谱')
  expect(copyTitle('歌'.repeat(30), [])).toHaveLength(30)
})
