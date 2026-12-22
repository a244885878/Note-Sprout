import { pianoKeys, type keyboardMap } from '@notesprout/music-theory'
import type { CSSProperties, PointerEvent } from 'react'
import './keyboard.css'

interface Props {
  active: number[]
  target?: number
  hints: boolean
  mapping: ReturnType<typeof keyboardMap>
  split: boolean
  input: (source: string, midi?: number) => void
}

// E4 与 F4 间没有黑键，正好可以把琴面拆成两组各 26 白键、18 黑键。
function makeRow(keys: typeof pianoKeys) {
  const count = keys.filter((key) => !key.black).length
  let whites = 0
  const layout = keys.map((key) => {
    const left = key.black ? (whites / count) * 100 + '%' : undefined
    if (!key.black) whites++
    return { ...key, left }
  })
  return { count, layout }
}
const single = [makeRow(pianoKeys)]
const double = [makeRow(pianoKeys.slice(0, 44)), makeRow(pianoKeys.slice(44))]

export default function Keyboard({ active, target, hints, input, mapping, split }: Props) {
  const labels = new Map(mapping.map((key) => [key.midi, key.label]))
  const release = (event: PointerEvent) => input('pointer' + event.pointerId)
  const hit = (event: PointerEvent) => {
    const target = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>('[data-midi]')
    const midi = target && event.currentTarget.contains(target) ? target.dataset.midi : undefined
    input('pointer' + event.pointerId, midi ? Number(midi) : undefined)
  }
  function keyButton(key: (typeof single)[number]['layout'][number]) {
    const label = labels.get(key.midi)
    const showName = !key.black && (key.note.startsWith('C') || key.midi === 21)
    return (
      <button
        type="button"
        key={key.midi}
        className={key.black ? 'key accidental' : 'key natural'}
        style={{ left: key.left }}
        data-midi={key.midi}
        aria-label={label ? key.note + ' · ' + label : key.note}
        aria-current={target === key.midi ? 'step' : undefined}
        aria-pressed={active.includes(key.midi)}
        onKeyDown={(event) => {
          if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault()
            input('focused', key.midi)
          }
        }}
        onBlur={() => input('focused')}
        onKeyUp={(event) => {
          if (event.key === 'Enter' || event.key === ' ') input('focused')
        }}
      >
        {showName && <span className="note-name">{key.note}</span>}
        {hints && label && <span className="keycap">{label}</span>}
      </button>
    )
  }
  return (
    <div
      className="keyboard"
      role="group"
      aria-label="琴键"
      data-split={split}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        hit(event)
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) hit(event)
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onContextMenu={(event) => event.preventDefault()}
    >
      {(split ? double : single).map(({ count, layout }) => (
        <div
          className="key-row"
          key={count + '-' + layout[0]!.midi}
          style={{ '--white-keys': count } as CSSProperties}
        >
          {layout.map(keyButton)}
        </div>
      ))}
    </div>
  )
}
