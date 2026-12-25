import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { lyricClock } from '../src/lyrics/timeline'
import { arrange } from '../src/library/arrangement'
import { catalog, matches } from '../src/library/catalog'
import { position, playNote, scoreVelocity } from '../src/piano/session'
import SongPicker from '../src/library/SongPicker'
import MusicStand from '../src/score/MusicStand'

// 只用合成的测试资料，不依赖开发者的私人曲库。
const part = { name: '开头', bars: ['C 12345432', 'F/G 4-6-5-2-'], lyrics: ['小雨落下', '风吹来'] }
const input = {
  title: '雨点',
  author: '示例',
  search: 'yudian yd',
  bpm: 80,
  sections: [part, { name: '尾声', bars: ['G 5-432---', 'C 1-------'] }],
}
const song = arrange(input)
test.each([
  ['示例 - 雨点', '示例', '雨点'],
  ['示例—雨点-重奏', '示例', '雨点-重奏'],
  ['示例之外-雨点', '示例', '示例之外-雨点'],
  ['示例-雨点', '作者未知', '示例-雨点'],
  ['示例-', '示例', '示例-'],
])('选曲标题只分离已知的作者前缀，保留原始曲名 %s', (title, author, visible) => {
  const markup = renderToStaticMarkup(
    <SongPicker song={{ ...song, title, author }} choose={() => {}} manage={() => {}} />,
  )
  expect(markup).toContain(`aria-label="选曲，当前${title}"`)
  expect(markup).toContain(`<span>${visible}</span>`)
  expect(markup.includes('class="song-author"')).toBe(author !== '作者未知')
})
test('曲名、作者、搜索别名与来源标签都可搜索，坏文件和重复项不影响其他谱', () => {
  const { songs, invalid } = catalog([
    null,
    input,
    input,
    { ...input, title: '窗台上的芽' },
    { ...input, bpm: 900 },
  ])
  expect(songs).toHaveLength(3)
  expect(invalid).toBe(4)
  for (const word of ['《雨点》', '示例', '雨', 'Yu Dian', 'YD', '第三方'])
    expect(matches(song, word)).toBe(true)
  expect(matches(song, '原创')).toBe(false)
  expect(matches(songs[0]!, '自己作曲')).toBe(true)
  expect(catalog(undefined).songs.map(({ title }) => title)).toEqual(['窗台上的芽', '晴天'])
  for (const bad of ['C -----1--', 'X 12344321', 'C 12', 'G 9-------', 'C/G/F 11111111']) {
    expect(() => arrange({ ...input, sections: [{ name: '错误', bars: [bad] }] })).toThrow()
  }
})
test('独奏和弹唱谱有独立指法、力度和起点，共用小节时钟，结束后不越界', () => {
  expect(song.vocal.notes.map((n) => n.key.midi)).not.toEqual(
    song.solo.notes.map((n) => n.key.midi),
  )
  for (const score of [song.solo, song.vocal]) {
    expect(score.totalSlots).toBe(32)
    for (const note of score.notes) {
      expect(position('demo', 0, note.start, score)).toMatchObject({ index: note.index })
      expect(scoreVelocity({ mode: 'practice', index: note.index }, note.key.midi, score)).toBe(
        note.velocity,
      )
      const held = playNote({ mode: 'practice', index: note.index }, 'key', note.key.midi, score)
      expect(held).toMatchObject({ heldBy: 'key' })
      const after = playNote(held, 'key', undefined, score)
      expect(after).toEqual(
        note === score.notes.at(-1)
          ? { mode: 'complete', finished: 'practice' }
          : { mode: 'practice', index: note.index + 1 },
      )
    }
    expect(position('demo', 12, 0, score)).toEqual({ mode: 'complete', finished: 'demo' })
  }
})
test('同小节显示相同的私人歌词，弹唱另显示和弦，曲谱版本和乐队开关互相独立', () => {
  for (const arrangement of ['solo', 'vocal'] as const) {
    const score = song[arrangement]
    const markup = renderToStaticMarkup(
      <MusicStand
        compact
        hints
        session={{ mode: 'practice', index: score.measures[1]![0]!.index }}
        controls={{
          speed: 1,
          openLibrary: () => {},
          restart: () => {},
          toggle: () => {},
          togglePause: () => {},
          changeSpeed: () => {},
        }}
        browse={() => {}}
        selection={{
          song,
          arrangement,
          score,
          choose: () => {},
          bandEnabled: false,
          changeBand: () => {},
          clock: lyricClock(),
        }}
      />,
    )
    expect(markup).toContain('风吹来')
    expect(markup).toContain('学习用谱 · 非商用')
    expect(markup).toContain('弹唱伴奏')
    expect(markup.includes('chord-symbol')).toBe(arrangement === 'vocal')
    expect(markup.includes('cursor-sprout')).toBe(arrangement === 'solo')
  }
})
