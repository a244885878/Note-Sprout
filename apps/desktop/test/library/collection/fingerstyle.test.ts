import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { readScores } from '../../../personalScores'
import { canRemove, restoreEntries } from '../../../src/collection/store/context'
import { catalog, initialSong, matches, sprout } from '../../../src/library/catalog/catalog'
import { fingerstyleScore } from '../../../src/library/catalog/fingerstyle'
import { performanceScore } from '../../../src/library/score/performanceScore'
import { qingtian } from '../../../src/library/catalog/qingtian'
import { embeddedText, savedText } from '../../../src/lyrics/source/source'
import { cueAt, lyricTimeline } from '../../../src/lyrics/timing/timeline'
import { playNote, position } from '../../../src/piano/session/session'
import { availableRegisters, transpose } from '../../../src/piano/demo/fingering'

test('从指弹默认音区连续升降可到达琴面两端，低音越界不阻止其余弦移调', () => {
  const { solo } = qingtian
  expect(availableRegisters(solo, 1)).toEqual([-4, -3, -2, -1, 0, 1, 2, 3])
  expect(transpose(solo, 3).notes[0]!.key.midi).toBe(88)
  const down = transpose(solo, -2, 0, 'fold')
  expect(down.notes[0]!.key.midi).toBe(28)
  expect(Math.min(...down.demo!.map((n) => n.midi))).toBeGreaterThanOrEqual(21)
  for (const register of availableRegisters(solo, 1)) {
    const shifted = transpose(solo, register, -7, 'fold')
    expect(shifted.demo).toHaveLength(solo.demo!.length)
    expect(shifted.demo!.every((n) => n.midi >= 21 && n.midi <= 108)).toBe(true)
    expect(shifted.notes.every((n) => n.rest || (n.key.midi >= 21 && n.key.midi <= 108))).toBe(true)
    expect(
      [...shifted.picking!.values()].every((p) =>
        p.strings.every((n) => n.midi >= 21 && n.midi <= 108),
      ),
    ).toBe(true)
  }
})

// 只使用临时目录和测试音，不连接私人曲库。
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'notesprout-scores-'))
  return {
    write: (name: string, data: string | Uint8Array) => writeFileSync(join(dir, name), data),
    load: () => catalog(readScores(dir)),
    clear: () => rmSync(dir, { recursive: true, force: true }),
  }
}

test('公开曲库无需本机文件，直达链接选用独奏谱并保留同步歌词和演奏指法', () => {
  expect(initialSong('')).toBe(sprout)
  expect(initialSong('?song=other')).toBe(sprout)
  expect(initialSong('?song=qingtian')).toBe(qingtian)
  const { solo } = qingtian
  expect(qingtian).toMatchObject({
    source: 'published',
    title: '晴天',
    author: '周杰伦',
    preset: 'fingerstyle',
  })
  expect(qingtian.vocal).toBeUndefined()
  expect(qingtian.backing).toBeUndefined()
  expect(canRemove({ song: qingtian, id: 'default', revision: 0, raw: '' })).toBe(false)
  expect(matches(qingtian, '第三方')).toBe(true)
  expect(matches(qingtian, '原创')).toBe(false)
  expect(solo.bpm).toBe(69)
  expect(solo.measures).toHaveLength(37)
  expect(solo.demo).toHaveLength(347)
  expect(solo.picking?.size).toBe(316)
  const sections = [1, 5, 13, 21, 37].map(
    (n) => solo.picking?.get(solo.measures[n - 1]![0]!.index)?.section,
  )
  expect(sections).toEqual(['前奏', '主歌', '导歌', '副歌', '尾奏'])
  const cues = lyricTimeline(qingtian, '').filter((cue) => cue.words.length)
  expect(cues).toHaveLength(231)
  expect(new Set(cues.map((cue) => cue.line)).size).toBe(27)
  const attacks = solo.notes.filter((n) => !n.rest && !n.tied).map((n) => n.start * solo.eighth)
  expect(cues.every((cue) => attacks.some((t) => Math.abs(t - cue.at) < 0.0011))).toBe(true)
})

test.each([
  [-1, 0],
  [0, 1],
  [1, -2],
])('指弹谱移调 %i 八度、%i 半音保留每次拨弦的时值和位置', (register, steps) => {
  const { solo } = qingtian
  const shift = register * 12 + steps
  const moved = transpose(solo, register, steps)
  expect(moved.demo).toEqual(solo.demo!.map((n) => ({ ...n, midi: n.midi + shift })))
  expect(moved.notes.map((n) => [n.start, n.duration, n.rest ? 0 : n.key.midi])).toEqual(
    solo.notes.map((n) => [n.start, n.duration, n.rest ? 0 : n.key.midi + shift]),
  )
  expect(moved.nextNote(0)).toBe(moved.notes[1])
  expect(moved.measures.flat()).toEqual(moved.notes)
  expect(moved.picking?.size).toBe(solo.picking?.size)
  for (const [index, pick] of solo.picking!) {
    expect(moved.picking?.get(index)?.strings).toEqual(
      pick.strings.map((n) => ({ ...n, midi: n.midi + shift })),
    )
  }
  expect(solo.demo![0]!.midi).toBe(52)
})

test('本机定名指弹谱只替换一次，损坏时使用公开版，普通同名文件不覆盖内置谱', ({
  onTestFinished,
}) => {
  const files = fixture()
  onTestFinished(files.clear)
  files.write('other.mid', '无关文件')
  expect(files.load()).toEqual({ songs: [sprout, qingtian], invalid: 0 })
  const sheet = {
    title: '测试',
    author: '音芽',
    bpm: 120,
    sections: [{ name: '前奏', bars: ['C 1-------'] }],
  }
  files.write('a.notes.json', JSON.stringify(sheet))
  files.write('qingtian.mid', '截断')
  expect(files.load().songs.map((s) => s.title)).toEqual([
    sprout.title,
    qingtian.title,
    sheet.title,
  ])
  expect(files.load().invalid).toBe(1)
  files.write('晴天.notes.json', JSON.stringify({ ...sheet, title: '指弹练习' }))
  const { songs, invalid } = files.load()
  expect(invalid).toBe(1)
  expect(songs).toHaveLength(3)
  const song = songs[1]!
  expect(song).toMatchObject({
    source: 'personal',
    title: '晴天',
    author: '周杰伦',
    preset: 'fingerstyle',
    solo: { instrumental: true },
  })
  expect(song.harmony?.[0]?.section).toBe('前奏')
  expect(song.vocal).toBeUndefined()
  expect(song.backing).toBeUndefined()
  expect(songs[2]?.vocal).toBeDefined()
  expect(matches(song, 'Qing Tian')).toBe(true)
  const row = { id: 'test', revision: 0, raw: '', song }
  expect(canRemove(row)).toBe(false)
  expect(
    restoreEntries([row], [{ id: row.id, revision: 1, raw: '', deleted: true }]).rows,
  ).toHaveLength(1)
  files.write('qingtian.notes.json', JSON.stringify({ ...sheet, title: '另一份指弹练习' }))
  expect(files.load().invalid).toBe(2)
  const ordinary = catalog([{ ...sheet, title: '晴天' }])
  expect(ordinary.songs[1]).toBe(qingtian)
  expect(ordinary.songs[2]).toMatchObject({ title: '晴天', source: 'personal' })
  expect(ordinary.songs[2]?.preset).toBeUndefined()
})

test('本机文件按原始字节判重，同名、同速度和同小节数的不同谱可并存', ({ onTestFinished }) => {
  const files = fixture()
  onTestFinished(files.clear)
  const data = JSON.stringify({
    title: '练习',
    author: '示例',
    bpm: 84,
    sections: [{ name: '练习', bars: ['C 1-------'] }],
  })
  files.write('a.notes.json', data)
  files.write('b.notes.json', data.replace('1-------', '3-------'))
  files.write('c.notes.json', data)
  const result = files.load()
  expect(result.songs).toHaveLength(4)
  const [one, two] = result.songs.slice(2)
  expect(one?.fileKey).toMatch(/^[0-9a-f]{64}$/)
  expect(two?.fileKey).not.toBe(one?.fileKey)
})

test('本机 MIDI 指弹谱按源文件保留同时起音和不同的松弦时间', ({ onTestFinished }) => {
  const files = fixture()
  onTestFinished(files.clear)
  // 复用 notation.test.ts 的同拍双音 MIDI 事件。
  const marker = (kind: number, name: string) => {
    const data = new TextEncoder().encode(name)
    return [0, 255, kind, data.length, ...data]
  }
  const events = [
    ...marker(6, '前奏'),
    ...marker(7, 'TAB 双音'),
    ...[0, 144, 60, 90, 0, 64, 85, 96, 64, 0, 129, 64, 60, 0, 0, 255, 47, 0],
  ]
  files.write(
    'qingtian.mid',
    Uint8Array.from([
      77,
      84,
      104,
      100,
      0,
      0,
      0,
      6,
      0,
      0,
      0,
      1,
      0,
      96,
      77,
      84,
      114,
      107,
      0,
      0,
      0,
      events.length,
      ...events,
    ]),
  )
  const lyrics = '[00:00.000]甲<00:00.250>乙'
  files.write('qingtian.lrc', lyrics)
  const song = files.load().songs[1]!
  const { solo } = song
  expect(embeddedText(song)).toBe(lyrics)
  expect(savedText(song, lyrics)).toBe('')
  expect(cueAt(lyricTimeline(song, ''), 0.25)).toMatchObject({ active: 1, words: ['甲', '乙'] })
  expect(cueAt(lyricTimeline(song, '[00:00.000]改'), 0.25)?.words).toEqual(['改'])
  files.write('qingtian.lrc', '[99:00.00]越界')
  expect(embeddedText(files.load().songs[1]!)).toBe('')
  expect(solo.demo).toEqual([
    { midi: 64, start: 0, seconds: 0.5, velocity: 85 },
    { midi: 60, start: 0, seconds: 1.5, velocity: 90 },
  ])
  expect(solo.notes.filter((n) => !n.rest).map((n) => n.key.midi)).toEqual([64])
  expect(solo.picking?.get(0)).toEqual({
    section: '前奏',
    fingering: '双音',
    strings: [solo.demo![1]],
  })
  expect(solo.picking?.size).toBe(1)
  expect(performanceScore(solo)).toBe(solo)
})

test('标有琶音的额外弦归入同一次按键，休止和跨小节延音不挤占指法提示', () => {
  const tab = { section: '测试', fingering: '琶音' }
  const note = { midi: 60, start: 3, end: 5, tab }
  const score = fingerstyleScore({
    tracks: [
      {
        name: '',
        notes: [
          note,
          { ...note, midi: 64, start: 3.05, tab: '+' },
          { ...note, start: 5, end: 6 },
          { ...note, start: 5.05, end: 6 },
        ],
      },
    ],
    tempos: [],
  })
  expect(score.demo).toHaveLength(4)
  expect(score.notes[0]?.rest).toBe(true)
  expect(score.picking?.get(1)?.strings).toEqual([score.demo![1]])
  expect(score.notes[2]?.tied).toBe(true)
  expect([...score.picking!.keys()]).toEqual([1, 3, 4])
})

test('仅衔接前奏和主旋律，保留密集起音、休止和跨线延长。跟练不重复按延音', () => {
  const note = { midi: 60, start: 0, end: 1 }
  const tracks = [
    { name: 'Guitar', notes: [note, { ...note, start: 0.125 }, { ...note, start: 2, end: 3 }] },
    { name: 'Melody', notes: [{ ...note, start: 2, end: 5, velocity: 99 }] },
    { name: 'Bass', notes: [{ ...note, midi: 36 }] },
  ]
  const score = fingerstyleScore({ tracks, tempos: [] })
  expect(score.demo?.map((n) => n.start)).toEqual([0, 0.0625, 1])
  expect(score.demo?.[0]?.seconds).toBe(0.5)
  expect(score.notes[0]?.seconds).toBe(0.0625)
  expect(position('demo', 0.063, 0, score)).toMatchObject({ index: 1 })
  expect(score.notes[2]?.rest).toBe(true)
  expect(score.notes[3]).toMatchObject({ velocity: 99, seconds: 1.5 })
  expect(score.notes[4]?.tied).toBe(true)
  const held = playNote({ mode: 'practice', index: 3 }, 'key', note.midi, score)
  expect(playNote(held, 'key', undefined, score)).toMatchObject({ mode: 'complete' })
  expect(() => fingerstyleScore({ tracks: tracks.slice(1), tempos: [] })).toThrow('单轨')
})
