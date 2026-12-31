import { Button, Input, InputNumber, Select, Slider, Form } from 'antd'
import { LeftOutlined, RightOutlined } from '@ant-design/icons'
import { pianoKeys } from '@notesprout/music-theory'
import { voicings, type Chord } from '../library/score/arrangement'
import type { Draft } from '../../../../tools/converter/src/score'

const chords = Object.keys(voicings).map((value) => ({ value, label: value }))
const pitches = pianoKeys.map((key) => ({ value: key.midi, label: key.note }))
type Bar = Draft['bars'][number]
interface Props {
  bar: Bar
  index: number
  total: number
  cursor: number
  live?: number
  select: (bar: number, offset: number) => void
  update: (measure: Bar) => void
  listen: () => void
}
export default function Measure({
  bar,
  index,
  total,
  cursor,
  live,
  select,
  update,
  listen,
}: Props) {
  const note = bar.slots[cursor]
  const velocity = note?.midi ? note.velocity : 76
  function changeNote(midi: number, level = velocity) {
    const slots = bar.slots.slice()
    slots[cursor] = midi ? { midi: Math.max(midi, 0), velocity: level } : null
    update({ ...bar, slots })
  }
  return (
    <>
      <div className="bar">
        <Button
          id="prev"
          icon={<LeftOutlined />}
          aria-label="上一小节"
          disabled={index === 0}
          onClick={() => select(index - 1, 0)}
        />
        <label>
          第{' '}
          <InputNumber
            id="bar"
            aria-label="小节号"
            min={1}
            max={total}
            precision={0}
            controls={false}
            value={index + 1}
            onChange={(n) => {
              if (n && n >= 1 && n <= total) select(n - 1, 0)
            }}
          />{' '}
          小节
        </label>
        <Button
          id="next"
          icon={<RightOutlined />}
          aria-label="下一小节"
          disabled={index === total - 1}
          onClick={() => select(index + 1, 0)}
        />
        {bar.chords.map((chord, i) => (
          <label key={i}>
            {i ? '后两拍' : '前两拍'}
            <Select<Chord>
              id={i ? 'right' : 'left'}
              aria-label={i ? '后两拍' : '前两拍'}
              value={chord}
              options={chords}
              onChange={(value) =>
                update({ ...bar, chords: i ? [bar.chords[0], value] : [value, bar.chords[1]] })
              }
            />
          </label>
        ))}
      </div>
      <div id="notes" aria-label="小节音符">
        {bar.slots.map((slot, i) => (
          <Button
            key={i}
            className={live === i ? 'live' : ''}
            aria-pressed={cursor === i}
            onClick={() => select(index, i)}
          >
            <small>{i % 2 ? '·' : 1 + i / 2 + ' 拍'}</small>
            <span>{slot?.midi === 0 ? '休' : slot ? pianoKeys[slot.midi - 21]?.note : '—'}</span>
            <i style={{ width: ((slot?.velocity ?? 0) / 127) * 100 + '%' }} />
          </Button>
        ))}
      </div>
      <div className="adjust">
        <label>
          音高
          <Select<number>
            id="pitch"
            virtual={false}
            showSearch={{ optionFilterProp: 'label' }}
            aria-label="音高"
            value={note?.midi === 0 ? -1 : (note?.midi ?? 0)}
            options={[
              { label: '延续前音', value: 0, disabled: cursor === 0 },
              ...pitches,
              { label: '休止', value: -1 },
            ]}
            onChange={(midi) => changeNote(midi)}
          />
        </label>
        <div className="velocity-field">
          力度
          <Slider
            id="velocity"
            ariaLabelForHandle="力度"
            min={1}
            max={127}
            value={velocity}
            disabled={!note?.midi}
            onChange={(v) => {
              if (note?.midi) changeNote(note.midi, v)
            }}
          />
        </div>
        <output id="level">{note?.midi === 0 ? '休止' : note ? note.velocity : '延音'}</output>
        <Button id="listen" disabled={!note?.midi} onClick={listen}>
          听这个音
        </Button>
      </div>
      <Form.Item label="本小节歌词" htmlFor="lyric">
        <Input
          id="lyric"
          maxLength={32}
          placeholder="选填，每小节一句。也可以在音芽里另导入 LRC。"
          value={bar.lyric}
          onChange={(e) => update({ ...bar, lyric: e.target.value })}
        />
      </Form.Item>
    </>
  )
}
