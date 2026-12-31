import type { Phrasing } from '../../../../src/library/score/phrasing'
import { keyName } from '../../samples/bank'
import { pendingPitch, type Pitch } from '../analysis/pitch'

export function PitchPanel({ item, note }: { item: Pitch; note: Phrasing[number] }) {
  const { key, target, measured, confidence } = item
  const delta = target - key
  const diff = measured - key * 100
  const side = diff > 0 ? '高' : diff < 0 ? '低' : ''
  const estimate = !measured
    ? '未测到稳定基频'
    : diff
      ? '人声比原键' + side + ' ' + Math.abs(diff) + ' 音分'
      : '人声与原键一致'
  const result = delta
    ? '建议' + (delta > 0 ? '升高' : '降低') + ' ' + Math.abs(delta) + ' 个半音'
    : pendingPitch(item)
      ? '待确认，保留原键'
      : '保留原键'
  const extent = Math.abs(delta) === 12 ? 12 : Math.abs(diff) > 250 && measured ? 12 : 3
  const left = Math.max(21, Math.min(108 - extent * 2, key - extent))
  const x = (k: number) => 24 + (550 * (k - left)) / (2 * extent)
  const shown = measured / 100 >= left && measured / 100 <= left + extent * 2
  const marks = Array.from({ length: 2 * extent + 1 }, (_, i) => i + left)
  return (
    <div className="vocal-wave">
      <div className="vocal-conclusion">
        <strong>
          原键 {keyName(key)}
          {delta ? ' → ' + keyName(target) : ''}
        </strong>
        <span>{result}</span>
      </div>
      <svg viewBox="0 0 598 87" role="img" aria-label={estimate + '，' + result}>
        <path d="M24 44H574" stroke="#8da68b" strokeWidth="1.2" />
        {marks.map((n, i) => (
          <g key={n}>
            <path d={'M' + x(n) + ' 39v10'} stroke="#8da68b" />
            {n === key ||
            n === target ||
            extent === 3 ||
            (i % 6 === 0 && Math.min(Math.abs(n - key), Math.abs(n - target)) > 1) ? (
              <text
                x={x(n)}
                y={73}
                textAnchor="middle"
                fill={n === key ? '#2e593e' : n === target ? '#9b4219' : '#58705e'}
              >
                {keyName(n)}
              </text>
            ) : null}
          </g>
        ))}
        <circle cx={x(key)} cy={44} r={7} fill="#41674d" />
        {!!delta && <circle cx={x(target)} cy={44} r={7} fill="#b35323" />}
        {shown && (
          <g transform={'translate(' + x(measured / 100) + ' 0)'}>
            <text y={16} textAnchor="middle">
              人声
            </text>
            <path d="M-6 22H6L0 32Z" fill="#446655" />
          </g>
        )}
      </svg>
      <div className="vocal-conclusion">
        <span>{estimate}</span>
        <span>
          {note[1] - note[0]} 毫秒{measured ? ' · 稳定度 ' + (confidence / 1000).toFixed(2) : ''}
        </span>
      </div>
      {pendingPitch(item) && <p>偏移至少半个音，但换键依据不足。可切换人声和原谱复听。</p>}
    </div>
  )
}
