import { keyName } from '../../samples/bank'
import type { Group } from '../workers/syllables'
import type { Session } from '../review/input'

export function GroupPanel({ session, item }: { session: Session; item: Group }) {
  const first = session.notes.slice(item.index, item.index + item.span)
  const last = item.notes
  const start = first[0]![0]
  const end = Math.max(first.at(-1)![1], last.at(-1)![1])
  const x = (ms: number) => 54 + ((ms - start) * 538) / (end - start)
  const change =
    item.shape === '合音'
      ? '试听滑入或持续发声时能否少敲一次。'
      : item.repeated
        ? '试听同一键的第二次落键是否与换字对齐。'
        : '试听每个字的起音，留意新落键的位置。'
  const summary = '原谱 ' + first.length + ' 次，建议 ' + last.length + ' 次'
  return (
    <div className="vocal-wave">
      <div className="vocal-conclusion">
        <strong>
          {item.shape} · {summary}
        </strong>
        <span>{end - start} 毫秒</span>
      </div>
      <svg viewBox="0 0 600 92" role="img" aria-label={summary + '，' + change}>
        {[first, last].map((notes, row) => (
          <g key={row} transform={'translate(0 ' + (9 + row * 41) + ')'}>
            <text y={20}>{row ? '建议' : '原谱'}</text>
            {notes.map(([on, off, key, velocity]) => {
              const w = x(off) - x(on)
              return (
                <g key={on}>
                  <rect
                    x={x(on)}
                    width={Math.max(0.7, w - 1.5)}
                    height={29}
                    rx={4}
                    fill={row ? '#ab4e20' : '#52765d'}
                  />
                  {w > 36 && (
                    <text y={20} className="vocal-pitch" textAnchor="middle" x={x(on) + w / 2}>
                      {keyName(key)}
                      {w >= 118 ? ' · 力度 ' + velocity : ''}
                    </text>
                  )}
                </g>
              )
            })}
          </g>
        ))}
        <path
          d={'M' + x(item.trigger) + ' 1V8m0 31v10m0 31v7'}
          stroke="#ab4e20"
          strokeWidth="2"
          strokeDasharray="3 2"
        />
      </svg>
      <div>{change}</div>
    </div>
  )
}
