import { useState } from 'react'
import { Select } from 'antd'
import { keyName } from '../../samples/bank'
import { type Session } from '../review/input'
import { type Layer } from '../analysis/layers'
import { point } from '../analysis/changes'
import { Listen } from '../audio/Listen'

export function LayerPanel({
  session,
  item,
  open,
}: {
  session: Session
  item: Layer
  open: boolean
}) {
  const { notes } = session
  const { index, key, target, references } = item
  const [ref, setRef] = useState<number | undefined>(references[0])
  const delta = target - key
  const line = (at: number) => [-2, -1, 0, 1, 2].map((d) => notes[at + d]?.[2])
  const a = line(index),
    b = ref === undefined ? undefined : line(ref)
  const title = delta ? '建议从 ' + keyName(key) + ' 改到 ' + keyName(target) : '只复听，保留原键'
  const rows = [{ value: a, label: '原谱' }, ...(b ? [{ value: b, label: '相似句' }] : [])]
  return (
    <>
      <div className="vocal-wave">
        <div className="vocal-conclusion">
          <strong>{title}</strong>
          {ref !== undefined && (
            <label className="vocal-row">
              对照乐句
              <Select
                size="small"
                aria-label="对照乐句"
                value={ref}
                onChange={setRef}
                className="vocal-reference"
                options={references.map((i) => ({
                  value: i,
                  label: point(notes[i]![0]) + ' · ' + keyName(notes[i]![2]),
                }))}
              />
            </label>
          )}
        </div>
        <div className="vocal-lines">
          {rows.map(({ value, label }) => (
            <div className="vocal-line" key={label}>
              <span>{label}</span>
              {value.map((n, i) => (
                <span className={'vocal-note' + (i === 2 ? ' center' : '')} key={i}>
                  {n === undefined ? '—' : keyName(n)}
                </span>
              ))}
            </div>
          ))}
        </div>
        <p>
          {b
            ? delta
              ? '两遍人声按中间音的起点对齐，可来回切换试听。'
              : '前后四个音相似，中间音不同。换键依据不足，建议保留原唱法。'
            : '附近旋律有变化，没有五音对应的参照段。请对照本段人声复听。'}
        </p>
      </div>
      <Listen session={session} edge={item} open={open} key={ref ?? -1} compareAt={ref} />
    </>
  )
}
