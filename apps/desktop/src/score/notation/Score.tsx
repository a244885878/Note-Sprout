import type { ScoreData } from '../../library/score/score'
import { voicings, type Chord, type Harmony } from '../../library/score/arrangement'
import { pianoKeys } from '@notesprout/music-theory'
import { NumberedNote, NumberedSignature } from './NumberedSymbols'
import { numberedBar, type Notation, type PrintedNote } from './numbered'
import './Score.scss'

// C 大调练习谱。五线谱的下加一线是 C4，相邻自然音相差半个线距。
const staff = [36, 50, 64, 78, 92]
const yAt = (degree: number) => 106 - (degree - 7) * 7
const xAt = (offset: number) => 22 + offset * 29
// 时间以逐音事件为准。极短换气只在引导中显示，谱上给密集音留出按键与触控空间。
function spaceNotes(bar: ScoreData['notes']) {
  const shown = bar.filter((note) => !note.rest || note.duration >= 0.48)
  const spacing = Math.min(1, 7 / Math.max(1, shown.length - 1))
  let previous = -spacing
  return shown.map((note, i) => {
    const latest = 7 - (shown.length - i - 1) * spacing
    const offset = Math.min(latest, Math.max(previous + spacing, note.offset))
    previous = offset
    const duration = Math.max(1, Math.round(Math.min(note.duration, 8 - note.offset)))
    return { ...note, offset, duration }
  })
}

function chordLabel(name: Chord, steps = 0) {
  if (steps % 12 === 0) return name
  const root = voicings[name][0] + (steps % 12)
  const pitch = pianoKeys[root - 21]!.note.slice(0, -1).replace('♯', '#')
  return name.endsWith('m') ? pitch + 'm' : pitch
}

function chordAt(measure: PrintedNote[], i: number) {
  // 简谱按符号宽度排版，把和弦放在对应拍上方。
  if (measure[0]?.figure) {
    for (const note of measure) {
      const symbol = note.figure?.symbols.find((s) => s.start >= 2 * i)
      if (symbol) return symbol.x
    }
  }
  return xAt(i * 4)
}

function Clef() {
  return (
    <svg className="signature" viewBox="0 0 94 160" aria-hidden="true">
      <path className="staff" d={staff.map((y) => `M0 ${y}h94`).join(' ')} />
      <g fill="currentColor">
        <path
          d="M37 88C17 80 26 56 42 60C65 65 56 100 33 96C13 93 7 70 23 53C34 41 54 29 41 7C15 24 52 95 43 112C39 121 23 119 23 108C23 100 35 100 35 108C35 112 32 114 29 114C36 119 44 113 42 102L30 38C28 26 35 12 41 7C48 15 51 29 42 42C36 52 18 60 18 76C18 91 36 100 47 89C60 76 40 56 30 72C27 78 32 85 37 88Z"
          fillRule="evenodd"
        />
        <path d="M32 37 44 102M31 36Q29 19 41 8" stroke="currentColor" strokeWidth="2" />
        {[36, 64].map((y) => (
          <path
            key={y}
            transform={`translate(63 ${y})`}
            d="M12 1H20L5 18H13V12L19 6V18H23V21H19V24L22 26V27H10V26L13 24V21H0V18Z"
          />
        ))}
      </g>
    </svg>
  )
}

function StaffNote({
  note,
  measure,
  score,
}: {
  note: ScoreData['notes'][number]
  measure: ScoreData['notes']
  score: ScoreData
}) {
  const { key, degree, duration, offset, index, shift, tied } = note
  const y = yAt(degree)
  const { notes } = score
  const previous = measure.filter((n) => !n.rest && n.index < index && n.degree === degree).at(-1)
  const accidental = key.black ? '♯' : previous?.key.black ? '♮' : undefined
  const firstOfPair = offset % 2 === 0
  const neighbor = notes[firstOfPair ? index + 1 : index - 1]
  const paired =
    !score.precise &&
    duration === 1 &&
    !neighbor?.rest &&
    neighbor?.duration === 1 &&
    neighbor.measure === measure[0]!.measure
  const dy = paired && neighbor ? (yAt(neighbor.degree) - y) * 0.32 : 0
  const down = paired && neighbor ? degree + neighbor.degree >= 26 : degree >= 13
  const dx = down ? -7 : 7
  const end = (down ? 39 : -39) + dy
  return (
    <>
      {[22, 106, 120]
        .filter((line) => (line < 36 ? y <= line : y >= line))
        .map((line) => (
          <path key={line} d={`M-12 ${line - y}h24`} stroke="currentColor" strokeWidth="1.6" />
        ))}
      {tied && (
        <path
          d="M-19 7 Q-10 14 0 7"
          stroke="currentColor"
          fill="none"
          strokeWidth="1.5"
          aria-label="延音"
        />
      )}
      {accidental && (
        <text className="sharp-sign" x="-16" y="6">
          {accidental}
        </text>
      )}
      {shift !== 0 && (
        <text className="octave-mark" textAnchor="middle" y={15 - y}>
          {shift > 0 ? '↑' : '↓'}
          {Math.abs(shift) * 7 + 1}
        </text>
      )}
      <ellipse rx="8.2" ry="5.6" transform="rotate(-22)" fill="currentColor" />
      {duration >= 4 && <ellipse rx="3.6" ry="5.2" transform="rotate(-40)" fill="var(--paper)" />}
      {duration < 8 && <path d={`M${dx} 0V${end}`} stroke="currentColor" strokeWidth="1.8" />}
      {(duration === 3 || duration === 6) && (
        <circle cx="12" cy={y % 14 === 8 ? -6 : 0} r="2.2" fill="currentColor" />
      )}
      {duration === 1 && !paired && (
        <path
          transform={`translate(${dx},${end}) scale(1,${down ? -1 : 1})`}
          d="M0 0Q1 5 8 12T9 28Q13 15 0 10Z"
          fill="currentColor"
        />
      )}
      {paired && firstOfPair && neighbor && (
        <path
          d={`M${dx - 0.8} ${end}l30.6 ${yAt(neighbor.degree) - y - 2 * dy}v${down ? -5 : 5}l-30.6 ${y - yAt(neighbor.degree) + 2 * dy}Z`}
          fill="currentColor"
        />
      )}
    </>
  )
}

interface Props {
  score: ScoreData
  title: string
  notation?: Notation
  chords?: Harmony[]
  current?: number
  hints: boolean
  speed: number
  first: number
  perPage: number
  browse?: (index: number) => void
}

export default function Score({
  current,
  hints,
  speed,
  first,
  perPage,
  browse,
  score,
  title,
  chords,
  notation = 'staff',
}: Props) {
  const { notes, measures } = score
  const barCount = measures.length
  const numbered = notation === 'numbered'
  const visible: PrintedNote[][] = measures.slice(first, first + perPage).map((bar) => {
    if (numbered) return numberedBar(bar)
    return score.precise ? spaceNotes(bar) : bar
  })
  // 每小节的 viewBox 宽 248。将空缺小节均分到两侧，翻页时保持谱号和音符大小不变。
  const margin = ((perPage - visible.length) * 248) / 2
  const spacer = margin > 0 && <div style={{ flex: margin }} aria-hidden="true" />
  const cursor =
    current === undefined ? undefined : visible.flat().find((note) => note.index === current)
  const cursorX = cursor && (cursor.figure?.x ?? xAt(cursor.offset))
  const cursorWidth = Math.min(26, cursor?.figure?.symbols[0]?.width ?? 26)
  const sprout = cursor && !chords && (numbered || (!cursor.shift && cursor.degree < 19))
  const cursorTop = sprout ? 17 : 5
  const next = current === undefined ? undefined : score.nextNote(current)?.index
  return (
    <div
      className="score"
      data-notation={notation}
      aria-label={`《${title}》${numbered ? '简谱' : '五线谱'}`}
    >
      {spacer}
      {numbered ? <NumberedSignature /> : <Clef />}
      {visible.map((measure) => (
        <svg
          className="measure"
          key={measure[0]!.measure}
          viewBox="0 0 248 160"
          aria-label={`第 ${measure[0]!.measure + 1} 小节`}
        >
          {cursor && cursorX !== undefined && cursor.measure === measure[0]!.measure && (
            <>
              <rect
                className="cursor"
                x={cursorX - cursorWidth / 2}
                y={cursorTop}
                width={cursorWidth}
                height={156 - cursorTop}
                rx="6"
              />
              {sprout && (
                <g
                  className="cursor-sprout"
                  transform={`translate(${cursorX} ${cursorTop})`}
                  aria-hidden="true"
                >
                  <path fill="#638449" d="M-1 0 Q-1 -6 3 -10 L4 -9 Q1 -6 1 0 Z" />
                  <path fill="#8cae40" d="M1 -6 Q1 -18 17 -20 Q15 -7 3 -6 L12 -15 Z" />
                  <path fill="#acc953" d="M-1 -3 Q-13 -3 -17 -15 Q-4 -15 -1 -5 L-12 -11 Z" />
                </g>
              )}
            </>
          )}
          {chords?.[measure[0]!.measure]?.chords.map((name, i, all) =>
            i === 0 || name !== all[0] ? (
              <text
                key={i}
                className="chord-symbol"
                x={chordAt(measure, i)}
                y="22"
                textAnchor="middle"
              >
                {chordLabel(name, score.transposition)}
              </text>
            ) : null,
          )}
          {!numbered && <path className="staff" d={staff.map((y) => `M0 ${y}h248`).join(' ')} />}
          <path d={numbered ? 'M247 37V104' : 'M247 36V92'} stroke="currentColor" />
          {measure[0]!.measure === barCount - 1 && (
            <path
              d={numbered ? 'M241 37v67m5 0V37' : 'M241 36v56m5 0V36'}
              stroke="currentColor"
              strokeWidth="2.5"
            />
          )}
          {measure.map((note, ordinal) => {
            const { key, degree, duration, offset, index, rest, tied, figure } = note
            const x = figure?.x ?? xAt(offset)
            const y = figure ? 0 : yAt(degree)
            const selected = index === current
            if (rest && !figure)
              return (
                <g key={index} className={selected ? 'current-note' : undefined} aria-label="休止">
                  {duration >= 4 ? (
                    <rect
                      x={x - 7}
                      y={duration === 8 ? 50 : 57}
                      width="14"
                      height="7"
                      fill="currentColor"
                    />
                  ) : duration === 1 ? (
                    <path
                      transform={`translate(${x} 64)`}
                      d="M-4 -8a3 3 0 1 0 3 3L6 -9L-1 11"
                      stroke="currentColor"
                      strokeWidth="2"
                      fill="none"
                    />
                  ) : (
                    <path
                      transform={`translate(${x} 64)`}
                      d="M-3 -16L5 -6L0 2L5 8Q-7 4 -2 15"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3.5"
                    />
                  )}
                  <text x={x} y="146" fontSize="12" textAnchor="middle" fill="currentColor">
                    休
                  </text>
                </g>
              )
            return (
              <g
                key={index}
                transform={`translate(${x} ${y})`}
                aria-label={rest ? '休止' : undefined}
                className={
                  selected ? 'current-note' : index < (current ?? 0) ? 'past-note' : undefined
                }
              >
                {figure ? (
                  <NumberedNote note={note} />
                ) : (
                  <StaffNote note={note} measure={measure} score={score} />
                )}
                {hints && index === next && (
                  <rect
                    className="next-note"
                    x={-Math.min(12, (figure?.width ?? 24) / 2)}
                    y={131 - y}
                    width={Math.min(24, figure?.width ?? 24)}
                    height="25"
                    rx="6"
                  />
                )}
                {hints && (
                  <text className="key-hint" textAnchor="middle" y={150 - y}>
                    {rest ? '休' : tied ? '延' : key.label}
                  </text>
                )}
                {browse && !rest && (
                  <rect
                    className="note-hit"
                    x={figure ? figure.from - x : score.precise ? -10 : -14}
                    y={4 - y}
                    width={
                      figure
                        ? figure.width - 1
                        : score.precise
                          ? xAt(measure[ordinal + 1]?.offset ?? 8) - x - 1
                          : duration * 29 - 2
                    }
                    height="152"
                    rx="6"
                    role="button"
                    aria-pressed={selected}
                    tabIndex={0}
                    aria-label={`${key.note}，${notes[index]!.touch}，约 ${(notes[index]!.seconds / speed).toFixed(1)} 秒`}
                    onClick={() => browse(index)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        browse(index)
                      }
                    }}
                  />
                )}
              </g>
            )
          })}
        </svg>
      ))}
      {spacer}
    </div>
  )
}
