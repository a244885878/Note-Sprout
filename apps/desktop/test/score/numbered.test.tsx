import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { pianoKeys } from '@notesprout/music-theory'
import { compileScore, scoreNote } from '../../src/library/score/score'
import { performanceScore } from '../../src/library/score/performanceScore'
import { sprout } from '../../src/library/catalog/catalog'
import { numberedBar, numberedPitch, rhythmMarks } from '../../src/score/notation/numbered'
import Score from '../../src/score/notation/Score'

test('简谱按 88 键的实际音高标高低八度和升号', () => {
  for (const { midi, note } of pianoKeys) {
    const { digit, octave } = numberedPitch(midi)
    expect(digit).toBe('CDEFGAB'.indexOf(note[0]!) + 1)
    expect(octave).toBe(Number(note.at(-1)) - 4)
  }
})

test('简谱时值保留减时线、附点、增时线和零，延长音无需重弹', () => {
  for (let i = 1; i <= 16; i++) {
    for (const rest of [true, false]) {
      const marks = rhythmMarks(i, rest)
      expect(
        marks.reduce((sum, item) => sum + (4 * (item.dotted ? 1.5 : 1)) / 2 ** item.lines, 0),
      ).toBe(i)
      if (rest) expect(marks.every((m) => !m.dash && !m.tie)).toBe(true)
    }
  }
  expect(rhythmMarks(3, false)[0]).toMatchObject({ lines: 1, dotted: true })
  expect(rhythmMarks(16, false).map((m) => m.dash)).toEqual([false, true, true, true])
  expect(rhythmMarks(5, false).at(-1)).toMatchObject({ lines: 2, tie: true })
})

test('精确示范的跨小节升音只起音一次，显示不影响原始秒数', () => {
  const bar = [[61, null, null, null, null, null, null, null], [72]] as const
  const score = performanceScore(compileScore([bar, bar], 120, [[1830, 2730, 61, 72]]))
  const original = structuredClone(score.notes)
  for (const measure of score.measures) {
    const marks = numberedBar(measure).flatMap((n) => n.figure.symbols)
    expect(marks.reduce((sum, m) => sum + m.length, 0)).toBe(16)
  }
  const svg = renderToStaticMarkup(
    <Score score={score} title="升音" notation="numbered" first={0} perPage={2} hints speed={1} />,
  )
  expect(svg.match(/class="numbered-sharp"/g)).toHaveLength(2)
  expect(svg).toContain('aria-label="延音"')
  expect(svg).toContain('>延</text>')
  expect(score.notes.filter((n) => !n.rest && !n.tied)).toHaveLength(1)
  expect(score.notes).toEqual(original)
})

test('密集的短音也按一小节四拍排版，不覆盖相邻触控位置', () => {
  const notes = Array.from({ length: 19 }, (_, i) =>
    scoreNote(60, 0, 70, i, 0, (i * 8) / 19, 8 / 19, 0.25),
  )
  const events = numberedBar(notes)
  const marks = events.flatMap((n) => n.figure.symbols)
  expect(marks.reduce((sum, m) => sum + m.length, 0)).toBe(16)
  expect(events).toHaveLength(notes.length)
  for (const [i, n] of events.entries()) {
    const { from, width, x } = n.figure
    expect(x).toBeGreaterThan(from)
    expect(from + width).toBeLessThanOrEqual(events[i + 1]?.figure.from ?? 243)
  }
})

test('默认五线谱和切换后的简谱共用翻页、起点、按键、力度和速度', () => {
  const props = {
    score: sprout.solo,
    title: sprout.title,
    current: 2,
    hints: true,
    speed: 0.75,
    first: 0,
    perPage: 2,
    browse: () => {},
  }
  const staff = renderToStaticMarkup(<Score {...props} />)
  const digits = renderToStaticMarkup(<Score {...props} notation="numbered" />)
  expect(staff).toContain('data-notation="staff"')
  expect(staff).not.toContain('numbered-digit')
  expect(digits).toContain('data-notation="numbered"')
  expect(digits).toContain('1=C')
  expect(digits).not.toContain('class="staff"')
  const hits = (svg: string) =>
    svg.match(/aria-pressed="(?:true|false)" tabindex="0" aria-label="[^"]+"/gi)
  expect(hits(staff)?.length).toBeGreaterThan(2)
  expect(hits(digits)).toEqual(hits(staff))
  expect(digits).toContain('class="next-note"')
  expect(digits).toContain('class="current-note"')
  const hidden = renderToStaticMarkup(<Score {...props} notation="numbered" hints={false} />)
  expect(hidden).not.toContain('class="key-hint"')
  expect(hidden).toContain('class="numbered-digit"')
})
