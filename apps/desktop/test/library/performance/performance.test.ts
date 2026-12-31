import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { useInstrument } from '../../../src/piano/session/useInstrument'
import { afterEach, expect, test, vi } from 'vitest'
import { arrange } from '../../../src/library/score/arrangement'
import { compileScore, type ScoreData } from '../../../src/library/score/score'
import { keyboardMap } from '@notesprout/music-theory'
import { vocalNotes } from '../../../src/transcribe/vocal/vocals'
import { createPlayback } from '../../../src/piano/session/playback'
import { recommend, readChoice, saveChoice } from '../../../src/piano/tones/recommendation'
import { applyRange, guideNotes, transpose, fits } from '../../../src/piano/demo/fingering'
import { pack, unpack, revise } from '../../../../../tools/converter/src/score'

afterEach(() => vi.unstubAllGlobals())
const sheet = {
  title: '弱起和延音',
  author: '音芽',
  bpm: 120,
  sections: [{ name: '练习', bars: ['C 12345671', 'G 55555555'] }],
  phrasing: [
    [60, 150, 60, 76],
    [160, 235, 64, 80],
    [350, 500, 67, 55],
    [1850, 2350, 69, 95],
    [2850, 3850, 60, 77],
  ],
}

test('人声短音不被八分格吞掉，颤音不重击，停顿和真实八度变化保留', () => {
  let phase = 0
  const voice = Float32Array.from({ length: 8000 * 4 }, (_, i) => {
    const t = i / 8000
    const midi =
      t < 0.13
        ? 0
        : t < 0.24
          ? 60
          : t < 0.35
            ? 64
            : t < 0.47
              ? 67
              : t < 1
                ? 0
                : t < 2.68
                  ? 69 + 0.65 * Math.sin(32 * t)
                  : t < 3
                    ? 0
                    : 57
    phase += ((2 * Math.PI * 440) / 8000) * 2 ** ((midi - 69) / 12)
    return midi ? 0.2 * Math.sin(phase) : 0
  })
  const notes = vocalNotes(voice)
  expect(notes.map((n) => n.midi)).toEqual([60, 64, 67, 69, 57])
  expect(notes[0]!.start).toBeCloseTo(0.13, 2)
  expect(notes[3]!.end).toBeCloseTo(2.68, 2)
  expect(vocalNotes(new Float32Array(8000))).toEqual([])
})

test('弱起、切分、暂停续播和跨小节长音按原速毫秒调度，正式演奏不代弹', () => {
  const song = arrange(sheet)
  expect(song.vocal.demo).toBeUndefined()
  const play = vi.fn(() => vi.fn())
  const notify = vi.fn()
  const context = { currentTime: 0 }
  let draw = () => {}
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
    draw = callback
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const player = createPlayback('demo', 0, 1, { context, play }, notify, song.solo)
  expect(play.mock.calls).toEqual([
    [60, expect.closeTo(0.09), expect.any(Number), 76, expect.closeTo(0.09)],
    [64, expect.closeTo(0.19), expect.any(Number), 80, expect.closeTo(0.075)],
    [67, expect.closeTo(0.38), expect.any(Number), 55, expect.closeTo(0.15)],
  ])
  context.currentTime = 0.21
  draw()
  expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ event: 1, gap: false }))
  expect(guideNotes(song.solo, notify.mock.calls.at(-1)![0], 0).note.key.midi).toBe(64)
  player.pause()
  player.setSpeed(0.5)
  context.currentTime = 10
  player.resume()
  expect(play).toHaveBeenLastCalledWith(
    67,
    expect.closeTo(10.34),
    expect.any(Number),
    55,
    expect.closeTo(0.3),
  )
  player.stop()
  play.mockClear()
  createPlayback('demo', 8, 1, { context, play }, notify, song.solo).stop()
  expect(play).toHaveBeenCalledTimes(1)
  expect(play).toHaveBeenCalledWith(
    69,
    expect.closeTo(10.03),
    expect.any(Number),
    expect.any(Number),
    expect.closeTo(0.35),
  )
  play.mockClear()
  createPlayback('perform', 0, 1, { context, play }, notify, song.solo).stop()
  expect(play).not.toHaveBeenCalled()
})

test('画面停顿 650 毫秒时仍能听全弱起短音，画面恢复后不补敲，暂停能撤销预排音', () => {
  const song = arrange({
    ...sheet,
    phrasing: [
      [510, 575, 60, 67],
      [580, 675, 62, 71],
      [680, 850, 64, 80],
    ],
  })
  const context = { currentTime: 0 }
  const play = vi.fn(() => vi.fn())
  let draw = () => {}
  vi.stubGlobal('requestAnimationFrame', (frame: () => void) => {
    draw = frame
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const publish = vi.fn()
  const player = createPlayback(
    'demo',
    0,
    1,
    { context, play },
    vi.fn(),
    song.solo,
    undefined,
    publish,
  )
  context.currentTime = 0.65
  draw()
  expect(play.mock.calls).toEqual([
    [60, expect.closeTo(0.54), expect.any(Number), 67, expect.closeTo(0.065)],
    [62, expect.closeTo(0.61), expect.any(Number), 71, expect.closeTo(0.095)],
    [64, expect.closeTo(0.71), expect.any(Number), 80, expect.closeTo(0.17)],
  ])
  expect(publish).toHaveBeenLastCalledWith(expect.closeTo(0.62))
  player.pause()
  for (const call of play.mock.results) expect(call.value).toHaveBeenCalledOnce()
})

test('分轨示范在画面停顿两秒半时仍按时落键，变速和暂停能撤销后续音', () => {
  const phrasing = [1200, 2040, 2370, 2840, 3700].map((at) => [at, at + 100, 60, 64])
  const expression = phrasing.map(() => ({
    step: 0.01,
    levels: Array(10).fill(1),
    cents: Array(10).fill(0),
  }))
  const song = arrange({ ...sheet, phrasing, expression })
  const context = { currentTime: 0 }
  const play = vi.fn(() => vi.fn())
  let draw = () => {}
  vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
    draw = callback
    return 1
  })
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const publish = vi.fn()
  const player = createPlayback(
    'demo',
    0,
    1,
    { context, play },
    vi.fn(),
    song.solo,
    undefined,
    publish,
  )
  expect(play).toHaveBeenCalledTimes(4)
  expect(publish).toHaveBeenLastCalledWith(0)
  context.currentTime = 2.5
  draw()
  expect(play).toHaveBeenCalledTimes(5)
  expect(publish).toHaveBeenLastCalledWith(expect.closeTo(2.47))
  player.setSpeed(0.5)
  expect(play).toHaveBeenCalledTimes(7)
  for (const call of play.mock.results.slice(3, 5)) expect(call.value).toHaveBeenCalledOnce()
  expect(play).toHaveBeenLastCalledWith(
    60,
    expect.closeTo(4.96),
    expect.any(Number),
    64,
    expect.closeTo(0.2),
  )
  player.pause()
  for (const call of play.mock.results.slice(5)) expect(call.value).toHaveBeenCalledOnce()
})

test('转谱工具保留示范轨，人工改音只重写对应小节，拒绝非法或重叠的音符', () => {
  const song = arrange(sheet)
  const draft = unpack(song)
  expect(arrange(pack(draft)).solo.phrasing).toEqual(sheet.phrasing)
  const bars = draft.bars.slice()
  const slots = bars[0]!.slots.slice()
  slots[0] = { midi: 72, velocity: 80 }
  bars[0] = { ...bars[0]!, slots }
  const updated = arrange(pack(revise(draft, { bars }, 0))).solo
  expect(updated.phrasing?.[0]).toEqual([0, 250, 72, 80])
  expect(updated.phrasing?.at(-1)).toEqual(sheet.phrasing.at(-1))
  for (const bad of [
    [1, 250, 44, 125],
    [300, 300, 60, 80],
    [300, 500, 1, 90],
    [400, 4100, 60, 80],
    [300, 500, 60, 0],
  ]) {
    expect(() => arrange({ ...sheet, phrasing: [sheet.phrasing[0], bad] })).toThrow('示范')
  }
})

test('按旋律推荐音色与音区，按歌曲和声部只记忆音区，忽略旧版音色', () => {
  const low = recommend([{ seconds: 1, midi: 48 }])
  expect(low).toMatchObject({ tone: 'cello', octave: -1 })
  expect(recommend([{ seconds: 1, midi: 79 }]).tone).toBe('flute')
  expect(recommend([{ seconds: 0.1, midi: 63 }]).tone).toBe('epiano')
  expect(recommend([{ seconds: 0.1, midi: 63 }], true).tone).toBe('acoustic')
  const score = arrange(sheet).solo
  const mapped = applyRange(score, -1)
  expect(mapped.notes[0]!.key.label).not.toBe(score.notes[0]!.key.label)
  expect(mapped.notes.map((n) => n.key.midi)).toEqual(score.notes.map((n) => n.key.midi))
  expect(mapped.nextNote(0)).toBe(mapped.notes[1])
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key),
    setItem: (key: string, v: string) => store.set(key, v),
    removeItem: (key: string) => store.delete(key),
  })
  store.set(
    'notesprout.instrument.a.solo',
    JSON.stringify({ tone: 'harp', octave: 1, register: -1 }),
  )
  expect(readChoice('a.solo')).toStrictEqual({ octave: 1, register: -1 })
  saveChoice('a.solo', { octave: 0, register: 1 })
  expect(JSON.parse(store.get('notesprout.instrument.a.solo')!)).toEqual({ octave: 0, register: 1 })
  expect(readChoice('b.solo')).toBeUndefined()
  expect(readChoice('a.vocal')).toBeUndefined()
  saveChoice('a.solo', { octave: -3, register: -4, semitones: 11 })
  expect(readChoice('a.solo')).toEqual({ octave: -3, register: -4, semitones: 11 })
  store.set('notesprout.instrument.a.solo', JSON.stringify({ octave: 0, register: 0.5 }))
  expect(readChoice('a.solo')).toBeUndefined()
  saveChoice('a.solo')
  expect(readChoice('a.solo')).toBeUndefined()
})

test('弹唱自动键位避免在高音和经过音之间来回换区，不动实际琴键、节拍和手动选择', () => {
  const raw: ScoreData = compileScore(
    [
      [[64, 78, 66, 78, 67, 67, 66, 64], Array(8).fill(60)],
      [[60, 0, 64, 67, 60, 0, 64, 67], Array(8).fill(65)],
    ],
    132,
  )
  raw.pianoPedal = raw.notes.map(() => 0.16)
  const fixed = applyRange(raw, 0)
  const score = applyRange(raw, 0, true)
  const switches = (s: typeof score) =>
    s.notes.slice(1).filter((n, i) => n.octave !== s.notes[i]!.octave).length
  expect(switches(score)).toBeLessThan(switches(fixed))
  expect(fixed.notes[1]!.key.code).toBe(fixed.notes[2]!.key.code)
  expect(score.notes[1]!.key.code).not.toBe(score.notes[2]!.key.code)
  expect(score.notes[1]!.key.code).toBe(score.notes[3]!.key.code)
  expect(score.measures[1]).toEqual(fixed.measures[1])
  expect(score.nextNote(1)).toBe(score.notes[2])
  expect(score.pianoPedal).toEqual(raw.pianoPedal)
  for (const [i, n] of score.notes.entries()) {
    if (n.rest) continue
    expect(n.key.midi).toBe(raw.notes[i]!.key.midi)
    expect(n.start).toBe(raw.notes[i]!.start)
    expect(n.seconds).toBe(raw.notes[i]!.seconds)
    expect(keyboardMap(n.octave).find((k) => k.code === n.key.code)?.midi).toBe(n.key.midi)
  }
})

test('自动指法保留休止后的换区机会，不把换区挪到相连的两键之间', () => {
  const intro = compileScore(
    [
      [
        [52, 0, 67, 77, null, null, null, null],
        [65, 40, 63, 70],
      ],
    ],
    120,
  )
  const view = applyRange({ ...intro, pianoPedal: [0.3, 0, 0.3, 0.3] }, 1, true)
  expect(view.notes.map((n) => n.octave)).toEqual([0, 1, 1, 1])
})

test('自动指法不能为了缩短移手而增加换区次数，休止与同音再击也算在内', () => {
  let state = 2
  const random = (n: number) => {
    state = (Math.imul(state, 214013) + 2531011) >>> 0
    return (state >>> 8) % n
  }
  const changes = (notes: ReturnType<typeof compileScore>['notes']) =>
    notes.slice(1).filter((n, i) => n.octave !== notes[i]!.octave).length
  for (let i = 0; i < 150; i++) {
    const octave = random(3) - 1
    const values = Array.from({ length: 8 }, () => (random(10) ? 43 + 12 * octave + random(39) : 0))
    if (!values.some(Boolean)) continue
    const raw = compileScore([[values, Array(8).fill(65)]], 126)
    const old = applyRange(raw, octave).notes
    const now = applyRange(raw, octave, true).notes
    expect(changes(now)).toBeLessThanOrEqual(changes(old))
    const line = now.filter((n) => !n.rest)
    expect(changes(line)).toBeLessThanOrEqual(changes(old.filter((n) => !n.rest)))
    for (const [i, n] of line.entries()) {
      const last = line[i - 1]
      if (!last) continue
      if (last.index + 1 === n.index && old[last.index]!.octave === old[n.index]!.octave)
        expect(last.octave).toBe(n.octave)
      if (last.key.midi === n.key.midi) expect(last.key.code).toBe(n.key.code)
      if (last.key.code === n.key.code)
        expect(old[last.index]!.key.code).toBe(old[n.index]!.key.code)
    }
  }
})

test('手动换八度同步改变谱面与发声音高，不改原谱、时间或伴奏，拒绝超出琴键的音', () => {
  const { solo } = arrange(sheet)
  const up = transpose(solo, 1)
  expect(up.demo?.[0]).toMatchObject({ midi: 72, start: 0.06, seconds: 0.09 })
  expect(up.notes[0]!.key.midi).toBe(72)
  expect(solo.notes[0]!.key.midi).toBe(60)
  expect(transpose(solo, -1).demo?.[0]?.midi).toBe(48)
  const edge = arrange({ ...sheet, phrasing: [[0, 200, 108, 60]] }).solo
  expect(fits(edge, 1)).toBe(false)
  expect(transpose(edge, 1)).toBe(edge)
})

test('初次选择曲谱仅匹配音区，主旋律与弹唱即使推荐其他音色也默认使用钢琴', () => {
  const { solo, vocal } = arrange(sheet)
  function Probe({ chords }: { chords: boolean }) {
    const view = useInstrument(chords ? vocal : solo, 'local', chords)
    expect(view.tone).toBe('piano')
    expect(view.recommendation?.tone).not.toBe('piano')
    expect(view.octave).toBe(view.recommendation?.octave)
    expect(view.register).toBe(view.recommendation?.register)
    return null
  }
  for (const chords of [false, true]) renderToStaticMarkup(createElement(Probe, { chords }))
})
