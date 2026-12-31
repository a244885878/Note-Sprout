import { useMemo } from 'react'
import { keyName } from '../../samples/bank'
import { type Session, vocalRate } from '../review/input'
import type { Edge } from '../analysis/changes'

const width = 490
export function Wave({ session, edge }: { session: Session; edge: Edge }) {
  const left = session.notes[edge.index - 1]!,
    right = session.notes[edge.index]!
  const center = right[0]
  const x = (ms: number) => Math.max(0, Math.min(width, ms - center + 280))
  const bars = useMemo(() => {
    const peaks: number[] = []
    for (let i = 0; i < width; i += 2) {
      const from = Math.floor(((center - 280 + i) * vocalRate) / 1000)
      const to = Math.floor(((center - 278 + i) * vocalRate) / 1000)
      let peak = 0
      for (let j = Math.max(0, from); j < Math.min(session.voice.length, to); j++)
        peak = Math.max(peak, Math.abs(session.voice[j]!))
      peaks.push(peak)
    }
    const scale = 27 / Math.max(1, ...peaks)
    return peaks.map((v, i) => 'M' + 2 * i + ' ' + (32 - v * scale) + 'v' + 2 * v * scale).join('')
  }, [center, session.voice])
  const gap = right[0] - left[1]
  const nextGap = edge.start - edge.stop
  const delta = (ms: number) =>
    ms === 0 ? '不动' : (ms > 0 ? '推迟 ' : '提前 ') + Math.abs(ms) + ' 毫秒'
  return (
    <div className="vocal-wave">
      <svg
        viewBox="0 0 610 136"
        role="img"
        aria-label={'人声波形，原谱间隔 ' + gap + ' 毫秒，建议间隔 ' + nextGap + ' 毫秒'}
      >
        <text x={0} y={36}>
          人声
        </text>
        <path d={bars} transform="translate(52 0)" stroke="#709280" strokeWidth={1.6} />
        {[
          { label: '原谱', start: right[0], stop: left[1], color: '#60816b' },
          { label: '建议', start: edge.start, stop: edge.stop, color: '#b35323' },
        ].map(({ label, start, stop, color }, i) => (
          <g transform={'translate(0 ' + (68 + i * 34) + ')'} key={label}>
            <text y={16}>{label}</text>
            <rect
              x={52 + x(left[0])}
              width={x(stop) - x(left[0])}
              height={22}
              rx={4}
              fill={color}
            />
            <rect
              x={52 + x(start)}
              width={x(right[1]) - x(start)}
              height={22}
              rx={4}
              fill={color}
            />
            <text className="vocal-pitch" x={44 + x(stop)} textAnchor="end" y={16}>
              {keyName(left[2])}
            </text>
            <text className="vocal-pitch" x={60 + x(start)} y={16}>
              {keyName(right[2])}
            </text>
            <text x={608} y={16} textAnchor="end">
              {start - stop} ms
            </text>
          </g>
        ))}
        <path
          d={'M' + (52 + x(edge.start)) + ' 0V99'}
          stroke="#a34c23"
          strokeWidth={1.2}
          strokeDasharray="3 3"
        />
      </svg>
      <div>
        前音松键{delta(edge.stop - left[1])}，后音落键{delta(edge.start - right[0])}。
      </div>
    </div>
  )
}
