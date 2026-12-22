import type { ScoreData } from '../library/score'
import type { Harmony } from '../library/arrangement'
import './score.css'

// C 大调练习谱。五线谱的下加一线是 C4，相邻自然音相差半个线距。
const staff = [36, 50, 64, 78, 92]
const yAt = (degree: number) => 106 - (degree - 7) * 7
const xAt = (offset: number) => 22 + offset * 29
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

interface Props {
  score: ScoreData
  title: string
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
}: Props) {
  const { notes, measures } = score
  const barCount = measures.length
  const cursor = current === undefined ? undefined : notes[current]
  return (
    <div className="score" aria-label={`《${title}》五线谱`}>
      <Clef />
      {measures.slice(first, first + perPage).map((measure) => (
        <svg
          className="measure"
          key={measure[0]!.measure}
          viewBox="0 0 248 160"
          aria-label={`第 ${measure[0]!.measure + 1} 小节`}
        >
          {cursor && cursor.measure === measure[0]!.measure && (
            <rect
              className="cursor"
              x={xAt(cursor.offset) - 13}
              y="5"
              width="26"
              height="151"
              rx="6"
            />
          )}
          {chords?.[measure[0]!.measure]?.chords.map((name, i, all) =>
            i === 0 || name !== all[0] ? (
              <text key={i} className="chord-symbol" x={xAt(i * 4)} y="22" textAnchor="middle">
                {name}
              </text>
            ) : null,
          )}
          <path className="staff" d={staff.map((y) => `M0 ${y}h248`).join(' ')} />
          <path d="M247 36V92" stroke="currentColor" />
          {measure[0]!.measure === barCount - 1 && (
            <path d="M241 36v56m5 0V36" stroke="currentColor" strokeWidth="2.5" />
          )}
          {measure.map(({ key, degree, duration, offset, index }) => {
            const x = xAt(offset)
            const y = yAt(degree)
            const selected = index === current
            const firstOfPair = offset % 2 === 0
            const neighbor = notes[firstOfPair ? index + 1 : index - 1]
            const paired =
              duration === 1 && neighbor?.duration === 1 && neighbor.measure === measure[0]!.measure
            const dy = paired && neighbor ? (yAt(neighbor.degree) - y) * 0.32 : 0
            const down = paired && neighbor ? degree + neighbor.degree >= 26 : degree >= 13
            const dx = down ? -7 : 7
            const end = (down ? 39 : -39) + dy
            return (
              <g
                key={index}
                transform={`translate(${x} ${y})`}
                className={
                  selected ? 'current-note' : index < (current ?? 0) ? 'past-note' : undefined
                }
              >
                {[106, 120, 134]
                  .filter((line) => y >= line)
                  .map((line) => (
                    <path
                      key={line}
                      d={`M-12 ${line - y}h24`}
                      stroke="currentColor"
                      strokeWidth="1.6"
                    />
                  ))}
                <ellipse rx="8.2" ry="5.6" transform="rotate(-22)" fill="currentColor" />
                {duration >= 4 && (
                  <ellipse rx="3.6" ry="5.2" transform="rotate(-40)" fill="var(--paper)" />
                )}
                {duration < 8 && (
                  <path d={`M${dx} 0V${end}`} stroke="currentColor" strokeWidth="1.8" />
                )}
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
                {hints && (
                  <text textAnchor="middle" y={150 - y}>
                    {key.label}
                  </text>
                )}
                {browse && (
                  <rect
                    className="note-hit"
                    x="-14"
                    y={4 - y}
                    width={duration * 29 - 2}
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
    </div>
  )
}
