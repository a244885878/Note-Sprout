import { pianoKeys, type keyboardMap } from '@notesprout/music-theory'
import { useLayoutEffect, useRef, type CSSProperties, type PointerEvent } from 'react'
import './Keyboard.scss'

interface Props {
  active: number[]
  target?: number
  next?: number
  full?: boolean
  compact?: boolean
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
// 练琴时保留映射区两侧的琴键，始终从白键开始并结束，不切断黑键。
const white = pianoKeys.filter((key) => !key.black)
function focusRow(start: number, compact: boolean) {
  const index = white.findIndex((key) => key.midi >= start)
  // 窄屏给 17 个映射白键留足宽度，桌面额外保留两侧的琴键。
  const width = compact ? 17 : 29
  const first = Math.max(0, Math.min(white.length - width, index - (compact ? 0 : 3)))
  return makeRow(pianoKeys.slice(white[first]!.midi - 21, white[first + width - 1]!.midi - 20))
}
const double = [makeRow(pianoKeys.slice(0, 44)), makeRow(pianoKeys.slice(44))]

export default function Keyboard({
  active,
  target,
  hints,
  input,
  mapping,
  split,
  compact = false,
  full = true,
  next,
}: Props) {
  const keyboard = useRef<HTMLDivElement>(null)
  const start = mapping[0]!.midi
  const end = mapping.at(-1)!.midi
  const layout = split ? 'double' : full ? 'full' : 'focus'
  const previous = useRef(layout)
  useLayoutEffect(() => {
    const before = previous.current
    previous.current = layout
    const keys = keyboard.current
    if (!keys || layout === before || !keys.animate) return
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (motion.matches) return
    // 只在布局变化时展开琴面。保持指针捕获和唯一的一套琴键，换区、亮键不触发动效。
    const animations = [...keys.children].map((row, index) => {
      const transform =
        layout === 'double'
          ? `translateY(${index ? 7 : -7}px) scaleY(.94)`
          : before === 'double'
            ? 'scaleY(.91)'
            : `scaleX(${layout === 'full' ? 1.04 : 0.96})`
      return row.animate(
        [
          { opacity: 0.32, transform },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 250, easing: 'cubic-bezier(0.22, 0.7, 0.18, 1)' },
      )
    })
    const cancel = () => animations.forEach((animation) => animation.cancel())
    motion.addEventListener('change', cancel)
    return () => {
      motion.removeEventListener('change', cancel)
      cancel()
    }
  }, [layout])

  useLayoutEffect(() => {
    const keys = keyboard.current
    if (!keys || split || !full) return
    // 单排全键盘只有在窄屏才需要横向滚动。仅在换区和尺寸变化时重新对齐。
    const center = () => {
      if (keys.scrollWidth <= keys.clientWidth) return
      const left = keys.querySelector<HTMLElement>(`[data-midi="${start}"]`)
      const right = keys.querySelector<HTMLElement>(`[data-midi="${end}"]`)
      if (left && right)
        keys.scrollLeft =
          (left.offsetLeft + right.offsetLeft + right.offsetWidth - keys.clientWidth) / 2
    }
    center()
    window.addEventListener('resize', center)
    return () => window.removeEventListener('resize', center)
  }, [split, full, start, end])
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
    const showName =
      !key.black &&
      (key.note.startsWith('C') || key.midi === 21 || key.midi === target || key.midi === next)
    return (
      <button
        type="button"
        key={key.midi}
        className={key.black ? 'key accidental' : 'key natural'}
        style={{ left: key.left }}
        data-midi={key.midi}
        data-next={(key.midi === next && next !== target) || undefined}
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
        {hints && label && (
          <span
            className={
              import.meta.env.MODE === 'desktop' && label.startsWith('⇧')
                ? 'keycap shifted-key'
                : 'keycap'
            }
          >
            {label}
          </span>
        )}
      </button>
    )
  }
  return (
    <div
      ref={keyboard}
      className="keyboard"
      role="group"
      aria-label="琴键"
      data-split={split}
      data-focus={!split && !full}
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
      {(split
        ? double
        : full
          ? single
          : import.meta.env.MODE === 'desktop' && end - start > 28
            ? [makeRow(pianoKeys.slice(start - 21, end - 20))]
            : [focusRow(start, compact)]
      ).map(({ count, layout }) => (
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
