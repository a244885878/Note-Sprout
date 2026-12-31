import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { keyboardMap, minOctave, maxOctave } from '@notesprout/music-theory'
import Keyboard from '../../src/piano/keyboard/Keyboard'
import { compileScore } from '../../src/library/score/score'

function render(octave: number, split = false, full = false, hints = true, compact = false) {
  const mapping = keyboardMap(octave)
  return renderToStaticMarkup(
    <Keyboard
      mapping={mapping}
      active={[]}
      input={() => {}}
      split={split}
      compact={compact}
      full={full}
      hints={hints}
      target={mapping[0]!.midi}
      next={mapping[1]!.midi}
    />,
  )
}

test('单排放大覆盖各个音区的全部映射键，当前音和下一音分别标识', () => {
  for (let octave = minOctave; octave <= maxOctave; octave++) {
    const html = render(octave)
    expect(html.match(/class="key natural"/g)).toHaveLength(29)
    expect(html.match(/class="keycap"/g)).toHaveLength(keyboardMap(octave).length)
    expect(html.match(/aria-current="step"/g)).toHaveLength(1)
    expect(html.match(/data-next="true"/g)).toHaveLength(1)
  }
})

test('窄屏单排放大保留完整映射，关闭提示不会改变可弹范围', () => {
  for (let octave = minOctave; octave <= maxOctave; octave++) {
    const html = render(octave, false, false, true, true)
    const withoutHints = render(octave, false, false, false, true)
    expect(html.match(/class="key natural"/g)).toHaveLength(17)
    expect(html.match(/class="keycap"/g)).toHaveLength(keyboardMap(octave).length)
    expect(withoutHints.match(/data-midi="\d+"/g)).toEqual(html.match(/data-midi="\d+"/g))
  }
})

test('展开与双排都能弹到全部 88 键，关闭提示只隐藏映射字母', () => {
  for (const split of [true, false]) {
    const html = render(0, split, !split, false)
    expect(html.match(/data-midi=/g)).toHaveLength(88)
    expect(html.match(/class="key-row"/g)).toHaveLength(split ? 2 : 1)
    expect(html).not.toContain('class="keycap"')
    expect(html).toContain('aria-current="step"')
  }
})

test('下一音的提示跳过休止，末音没有预告', () => {
  const score = compileScore(
    [
      [
        [60, null, 0, null, 0, null, 64, null],
        [66, 50, 50, 80],
      ],
    ],
    96,
  )
  expect(score.nextNote(0)?.key.note).toBe('E4')
  expect(score.nextNote(3)).toBeUndefined()
})
