import { readPhrasing, type Phrasing } from './phrasing'
import { compileScore, type Bar, type ScoreData } from './score'

// 第一个音是贝斯根音，后三个音是和声转位。弹唱时由演奏者负责分解和弦。
export const voicings = {
  C: [36, 60, 64, 67],
  F: [41, 60, 65, 69],
  G: [43, 59, 62, 67],
  Am: [45, 60, 64, 69],
  Dm: [38, 62, 65, 69],
  Em: [40, 59, 64, 67],
  Cm: [36, 60, 63, 67],
  'C#': [37, 61, 65, 68],
  'C#m': [37, 61, 64, 68],
  D: [38, 62, 66, 69],
  'D#': [39, 63, 67, 70],
  'D#m': [39, 63, 66, 70],
  E: [40, 59, 64, 68],
  Fm: [41, 60, 65, 68],
  'F#': [42, 61, 66, 70],
  'F#m': [42, 61, 66, 69],
  Gm: [43, 62, 67, 70],
  'G#': [44, 60, 63, 68],
  'G#m': [44, 59, 63, 68],
  A: [45, 61, 64, 69],
  'A#': [46, 62, 65, 70],
  'A#m': [46, 61, 65, 70],
  B: [47, 59, 63, 66],
  Bm: [47, 59, 62, 66],
} as const
export type Chord = keyof typeof voicings
export type Harmony = {
  section: string
  chorus: boolean
  chords: [Chord, Chord]
  lyric?: string
  pattern?: 'loop' | number[]
  strum?: number[]
  carry?: number
  beatOffset?: number
}
export type Arrangement = 'solo' | 'vocal'
const scale: Record<string, number> = {
  s: 55,
  l: 57,
  t: 59,
  '1': 60,
  '2': 62,
  '3': 64,
  '4': 65,
  '5': 67,
  '6': 69,
  '7': 71,
  i: 72,
  r: 74,
  m: 76,
}
function chord(name: string): Chord {
  if (!Object.hasOwn(voicings, name)) throw new Error('无法识别和弦')
  return name as Chord
}

// 转谱工具用八个时间格保存真实 MIDI 音高、延音及每次起音的力度。
function readBar(row: unknown): {
  symbol: string
  pitches: (number | null)[]
  strengths?: number[]
  pattern?: 'loop' | number[]
  strum?: number[]
  carry?: number
  beatOffset?: number
} {
  if (typeof row === 'string') {
    const [symbol, line, extra] = row.trim().split(/\s+/)
    if (!symbol || !line || extra || !/^[slt1-7irm][slt1-7irm-]{7}$/.test(line))
      throw new Error('请检查小节的和弦和旋律')
    return { symbol, pitches: Array.from(line, (digit) => scale[digit] ?? null) }
  }
  if (!row || typeof row !== 'object') throw new Error('请检查小节格式')
  const { symbol, pitches, strengths, pattern, strum, beatOffset, carry } = row as Record<
    string,
    unknown
  >
  if (
    typeof symbol !== 'string' ||
    !Array.isArray(pitches) ||
    pitches.length !== 8 ||
    pitches[0] == null ||
    !pitches.every((n) => n === null || n === 0 || (Number.isInteger(n) && n >= 21 && n <= 108)) ||
    !Array.isArray(strengths) ||
    strengths.length !== pitches.filter((n) => n !== null).length ||
    !strengths.every((n) => Number.isInteger(n) && n >= 1 && n <= 127)
  )
    throw new Error('请检查音域与力度标记')
  if (
    strum !== undefined &&
    (!Array.isArray(strum) ||
      strum.length !== 8 ||
      strum[0] === -1 ||
      !strum.every((n) => Number.isInteger(n) && n >= -1 && n <= 127))
  )
    throw new Error('请检查弹唱节奏')
  if (
    pattern !== undefined &&
    (!strum ||
      (pattern !== 'loop' &&
        (!Array.isArray(pattern) ||
          pattern.length !== 8 ||
          !pattern.every((n, i) =>
            strum[i] > 0 ? Number.isInteger(n) && n >= 21 && n <= 108 : n === 0,
          ))))
  )
    throw new Error('请检查弹唱音型')
  if (
    beatOffset !== undefined &&
    (typeof beatOffset !== 'number' ||
      !Number.isInteger(beatOffset) ||
      beatOffset < 0 ||
      beatOffset > 3)
  )
    throw new Error('请检查弹唱起拍')
  if (
    carry !== undefined &&
    ((!Array.isArray(pattern) && pattern !== 'loop') ||
      typeof carry !== 'number' ||
      !Number.isInteger(carry) ||
      carry < 0 ||
      carry > (pattern === 'loop' ? (beatOffset ?? 0) : 8))
  )
    throw new Error('请检查弹唱延音')
  return { symbol, pitches, strengths, pattern, strum, beatOffset, carry }
}

// 每小节前后各两拍，旋律用八分音符网格记谱，短横线延音。
export function arrange(input: unknown) {
  if (!input || typeof input !== 'object') throw new Error('请检查曲谱格式')
  const { title, author, bpm, sections, search = '' } = input as Record<string, unknown>
  if (
    typeof title !== 'string' ||
    !title.trim() ||
    title.length > 30 ||
    typeof author !== 'string' ||
    !author.trim() ||
    author.length > 50 ||
    typeof search !== 'string' ||
    !Number.isInteger(bpm) ||
    typeof bpm !== 'number' ||
    bpm < 40 ||
    bpm > 200 ||
    !Array.isArray(sections) ||
    !sections.length ||
    sections.length > 32
  )
    throw new Error('请检查曲目信息')
  const harmony: Harmony[] = []
  const melody: Bar[] = []
  for (const part of sections) {
    if (
      typeof part?.name !== 'string' ||
      part.name.length > 10 ||
      !Array.isArray(part.bars) ||
      !part.bars.length ||
      part.bars.length > 64
    )
      throw new Error('请检查曲谱段落')
    const chorus = part.chorus === true
    if (
      part.lyrics !== undefined &&
      (!Array.isArray(part.lyrics) || part.lyrics.length !== part.bars.length)
    )
      throw new Error('每小节对应一行歌词')
    for (const [index, row] of part.bars.entries()) {
      const { symbol, pitches, strengths, pattern, strum, beatOffset, carry } = readBar(row)
      if (symbol.split('/').length > 2) throw new Error('请检查小节的和弦和旋律')
      const [left, right] = symbol.split('/')
      const a = chord(left!),
        b = chord(right ?? left!)
      const lyric: unknown = part.lyrics?.[index]
      if (lyric !== undefined && (typeof lyric !== 'string' || lyric.length > 32))
        throw new Error('请检查歌词')
      harmony.push({
        section: part.name,
        chorus,
        chords: [a, b],
        lyric,
        pattern,
        strum,
        carry,
        beatOffset,
      })
      const velocities =
        strengths ??
        pitches.flatMap((midi, i) =>
          midi === null ? [] : [[78, 60, 72, 65, 81, 67, 71, 57][i]! + (chorus ? 9 : 0)],
        )
      melody.push([pitches, velocities])
    }
  }
  const { lyricPage, phraseSizes, practiceText, leadIn, phrasing, expression, instrumental } =
    input as Record<string, unknown>
  if (
    phraseSizes !== undefined &&
    (!Array.isArray(phraseSizes) ||
      phraseSizes.length !== harmony.length ||
      !phraseSizes.every((size) => Number.isInteger(size) && size >= 0 && size <= 24))
  )
    throw new Error('请检查歌词节拍')
  const scores = makeScores(
    melody,
    harmony,
    bpm,
    readPhrasing(phrasing, (melody.length * 240) / bpm),
    expression,
  )
  return {
    source: 'personal' as const,
    leadIn: typeof leadIn === 'number' && leadIn >= 0 && leadIn <= 900 ? leadIn : undefined,
    phraseSizes: phraseSizes as number[] | undefined,
    practiceText: typeof practiceText === 'string' ? practiceText : undefined,
    lyricPage:
      typeof lyricPage === 'string' &&
      /^https:\/\/www\.joox\.com\/hk\/single\/[\w%=-]+$/.test(lyricPage)
        ? lyricPage
        : undefined,
    title,
    author,
    search,
    ...scores,
    solo: { ...scores.solo, ...(instrumental === true && { instrumental: true }) },
  }
}

// 连续两句的四小节和声相同时，第二句改用顺着三音上行的指法。
// 各段独立起算，不跨过前奏、停奏、换拍或手写音型。
function answeringBars(harmony: Harmony[]) {
  const turns = new Set<number>()
  let start = 0
  for (const [i, bar] of harmony.entries()) {
    const prev = harmony[i - 1]
    if (bar.pattern !== 'loop' || !bar.strum?.some((v) => v > 0)) {
      start = i + 1
      continue
    }
    if (
      prev?.section !== bar.section ||
      prev.chorus !== bar.chorus ||
      prev.beatOffset !== bar.beatOffset
    )
      start = i
    if ((i - start) % 4 !== 3 || i - start < 7 || turns.has(i - 4)) continue
    const same = harmony.slice(i - 3, i + 1).every(({ chords: [a, b] }, j) => {
      const old = harmony[i - 7 + j]!.chords
      return a === old[0] && b === old[1]
    })
    if (same) for (let j = i - 3; j <= i; j++) turns.add(j)
  }
  // 同一和弦连弹两个完整小节时，第二遍也能沿用回句的和弦转位。
  // 只交换原有的三音、五音，留白、跨小节的低音和手写音型照旧。
  for (const [i, bar] of harmony.entries()) {
    const prev = harmony[i - 1]
    if (
      !prev ||
      turns.has(i - 1) ||
      bar.section !== prev.section ||
      bar.chorus !== prev.chorus ||
      bar.beatOffset !== prev.beatOffset ||
      bar.pattern !== 'loop' ||
      prev.pattern !== 'loop'
    )
      continue
    const [a, b] = bar.chords
    if (a !== b || prev.chords.some((chord) => chord !== a)) continue
    const offset = bar.beatOffset ?? 0
    if ([bar, prev].every((row) => row.strum![offset]! > 0 && row.strum![offset + 4]! > 0))
      turns.add(i)
  }
  return turns
}

export function makeScores(
  melody: Bar[],
  harmony: Harmony[],
  bpm: number,
  phrasing?: Phrasing,
  expression?: unknown,
) {
  const picking: Bar[] = []
  for (const {
    chords: [a, b],
    chorus,
  } of harmony) {
    const first = voicings[a],
      second = voicings[b]
    picking.push(
      chorus
        ? [
            [first[1], first[2], first[3], null, second[1], second[3], second[2], null],
            [78, 59, 72, 74, 65, 58],
          ]
        : [
            [first[1], null, first[3], first[2], second[1], null, second[2], second[3]],
            [69, 57, 52, 66, 54, 61],
          ],
    )
  }
  const last = voicings[harmony.at(-1)!.chords[1]]
  picking[picking.length - 1] = [
    [...picking.at(-1)![0].slice(0, 4), last[1], null, null, null],
    [70, 57, 52, 60],
  ]
  // 分轨自带的拨弦节奏优先，按实际换和弦的位置重置低音。保留手写谱的原织体。
  const answers = answeringBars(harmony)
  harmony.forEach(({ strum, chords, beatOffset, chorus, pattern }, index) => {
    if (!strum) return
    const strengths: number[] = []
    let picked = 0
    const pitches = strum.map((v, slot) => {
      const beat = slot - (beatOffset ?? 0)
      if (beat === 4 && chords[0] !== chords[1]) picked = 0
      if (v === -1) return null
      const answer = answers.has(index) && chords[0] === chords[1]
      const second =
        beat === 2 ||
        ((beat === 1 || beat === 3) &&
          strum[(beatOffset ?? 0) + 2] === -1 &&
          strum[beatOffset ?? 0]! > 0)
      const soften = answer && (second || beat === 6) ? 4 : 0
      strengths.push(Math.max(1, v - soften))
      if (!v) return 0
      if (Array.isArray(pattern)) return pattern[slot]!
      // 弱起跨线的第四拍仍属于上一和弦，不能提前弹出新根音。
      if (pattern === 'loop' && beat < 0 && harmony[index - 1]?.pattern === 'loop') {
        const [a, b] = harmony[index - 1]!.chords
        return voicings[b][0] + 12 + (a === b ? 0 : b.endsWith('m') ? 3 : 4)
      }
      const name = chords[beat < 4 ? 0 : 1]
      const chord = voicings[name]
      if (pattern === 'loop') {
        // 换和弦时弹新根音。两种弹法共用节奏和手位，和弦编辑后随之重算。
        const root = chord[0] + 12
        const third = root + (name.endsWith('m') ? 3 : 4)
        // 下一小节低音下行时，先经三音回根音，避免手从五音跨过一个八度。
        const next = harmony[index + 1]?.chords[0]
        const nextRoot = next ? voicings[next][0] + 12 : root
        const descend = !chorus && third - nextRoot > 7
        if (answer && beat > 0) {
          const last = !strum.slice(slot + 1).some((strength) => strength > 0)
          if (second) return last && third - nextRoot > 7 ? root - 5 : third
          if (beat === 4) return last && nextRoot < root ? root : root + 7
          if (beat === 6) return third - nextRoot > 7 ? root : third
        }
        if (second) {
          const held = !strum.slice(slot + 1).some((strength) => strength > 0)
          if (held && next && third - (voicings[next][0] + 12) > 7) return root - 5
          return descend || (held && next && root > voicings[next][0] + 12) ? third : root + 7
        }
        if (beat === 4 && chords[0] === chords[1] && !descend) return third
        if (beat === 6) return chords[0] === chords[1] ? root : third
        return root
      }
      if (beatOffset !== undefined) {
        // 以低音为中心使用邻近的三、五度。强奏段向上展开，再沿和弦音回到下一小节。
        // 分解和弦始终是单手的实际按键，关闭乐队后不添加任何其他声部。
        const root = chord[0] + 12
        const third = root + (name.endsWith('m') ? 3 : 4)
        const fifth = root + 7
        const next = harmony[index + 1]?.chords[0]
        const nextRoot = next ? voicings[next][0] + 12 : root
        const landing = third - nextRoot > 7 ? root : nextRoot > third ? fifth : third
        const line = chorus
          ? [root, third, fifth, root + 12, fifth, landing]
          : landing === fifth
            ? [root, fifth, third, fifth]
            : [root, third, fifth, landing]
        return line[picked++ % line.length]!
      }
      const line = [chord[0] + 12, chord[2], chord[3], chord[1]]
      return line[picked++ % 4]!
    })
    picking[index] = [pitches, strengths]
  })
  const vocal: ScoreData = compileScore(picking, bpm)
  if (harmony.some((b) => b.carry !== undefined)) {
    // 分解和弦之上的旋律会跨小节延续。踏板只影响自动器乐段的钢琴余音，
    // 不增加谱面按键，也不改变换手、歌词或进唱的位置。
    vocal.pianoPedal = vocal.notes.map((note, index) => {
      const bar = harmony[note.measure]!
      const carry = bar.carry
      if (note.rest || carry === undefined) return 0
      const next = vocal.nextNote(index)
      const gap = next ? (next.start - note.start - note.duration) * vocal.eighth : 0
      const lift = bar.pattern === 'loop' ? 0.3 : note.key.midi >= 76 ? 0.63 : 0.46
      if (!next) return lift
      const hold = note.offset + note.duration === 8 ? Math.min(gap, carry * vocal.eighth) : 0
      const interval = Math.abs(next.key.midi - note.key.midi)
      // 连续快速拨弦时只衔接下一次触键，避免三四个邻音叠在一起。
      const rapid = note.seconds + gap <= 0.29 && next.seconds <= 0.29
      // 换低音时，旧弦与新弦差半音最容易拍频。踏板托到下一次落键，
      // 让制音器的自然尾声完成衔接，同一根弦再击则立即收起。
      const overlap =
        interval < 3
          ? [0.006, 0.018, 0.045][interval]!
          : rapid
            ? Math.min(next.seconds * 0.8, 0.18)
            : lift
      return Math.min(hold + lift, gap + overlap)
    })
  }
  return {
    harmony,
    solo: compileScore(melody, bpm, phrasing, expression),
    vocal,
  }
}
