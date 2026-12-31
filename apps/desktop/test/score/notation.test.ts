import { expect, test } from 'vitest'
import { readNotation } from '../../src/notation/read'

const end = [0, 255, 47, 0]
function midi(tracks: number[][], name = '练习.mid') {
  const chunks = tracks.flatMap((data) => [77, 84, 114, 107, 0, 0, 0, data.length, ...data])
  const header = [
    77,
    84,
    104,
    100,
    0,
    0,
    0,
    6,
    0,
    tracks.length > 1 ? 1 : 0,
    0,
    tracks.length,
    0,
    96,
  ]
  return new File([Uint8Array.from([...header, ...chunks])], name)
}

test('MIDI 连续状态、同拍和弦、力度为零的松键和长时值', async () => {
  const file = midi([[0, 144, 60, 90, 0, 64, 85, 96, 64, 0, 129, 64, 60, 0, ...end]])
  const { notes, duration } = await readNotation(file)
  expect(notes).toEqual([
    { midi: 64, start: 0, end: 0.5, velocity: 85 },
    { midi: 60, start: 0, end: 1.5, velocity: 90 },
  ])
  expect(duration).toBe(1.5)
})

test('跨轨换速时音长包含两段节拍，主旋律优先于鼓点和伴奏', async () => {
  const tempo = [0, 255, 81, 3, 15, 66, 64, 96, 255, 81, 3, 7, 161, 32, ...end]
  const accompaniment = [0, 144, 60, 100, 96, 60, 100, 96, 60, 0, ...end]
  const drums = [0, 153, 37, 113, 24, 37, 0, ...end]
  const lead = [0, 255, 3, 4, 76, 101, 97, 100, 0, 145, 47, 72, 129, 64, 129, 47, 67, ...end]
  const result = await readNotation(midi([tempo, accompaniment, drums, lead], '测试.MIDI'))
  expect(result.bpm).toBe(60)
  expect(result.notes).toEqual([{ midi: 47, start: 0, end: 1.5, velocity: 72 }])
})

test('整微秒的速度舍入不会把第二小节首音挪到第一小节', async () => {
  const micros = Math.round(60000000 / 69)
  const tempo = [0, 255, 81, 3, micros >> 16, (micros >> 8) & 255, micros & 255]
  const single = [131, 0, 144, 60, 90, 96, 60, 0]
  const score = await readNotation(midi([[...tempo, ...single, ...end]]))
  expect(score.notes[0]?.start).toBe(240 / 69)
})

test('KAR 提取曲名和非鼓声道，不读取歌词事件', async () => {
  const title = [0, 255, 1, 5, ...new TextEncoder().encode('@TABC')]
  const lyric = [0, 255, 5, 2, 97, 98]
  const events = [0, 192, 1, 0, 144, 70, 95, 48, 128, 70, 0]
  const file = midi([[...title, ...lyric, ...events, ...end]], 'abc.kar')
  const result = await readNotation(file)
  expect(result.title).toBe('ABC')
  expect(result.notes.map((note) => note.midi)).toEqual([70])
})

test('错误事件不能借用下个轨道的数据，损坏输入和空谱需要提示', async () => {
  for (const data of [
    [0, 144, 60],
    [128, 128, 128, 128, 0],
    [0, 255, 1, 80],
    [0, 240, 60],
    [0, 60, 60],
  ])
    await expect(readNotation(midi([data, end]))).rejects.toThrow('MIDI')
  await expect(readNotation(midi([[0, 153, 41, 70, 96, 41, 0, ...end]]))).rejects.toThrow('打击乐')
  await expect(readNotation(new File([''], 'empty.mid'))).rejects.toThrow('非空')
  await expect(readNotation(new File(['bad'], 'compressed.mxl'))).rejects.toThrow('未压缩')
})

test('MusicXML 拒绝内部实体声明和非法编码', async () => {
  const entity = '<!DOCTYPE score-partwise [<!ENTITY x "other">]><score-partwise/>'
  await expect(readNotation(new File([entity], 'bad.xml'))).rejects.toThrow('实体')
  await expect(readNotation(new File([Uint8Array.of(255)], 'bad.musicxml'))).rejects.toThrow(
    'UTF-8',
  )
})
