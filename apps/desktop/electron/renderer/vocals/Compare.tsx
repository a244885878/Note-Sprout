import { useState } from 'react'
import { Button, Checkbox, Flex, Popconfirm, Segmented, Select } from 'antd'
import { LeftOutlined, RightOutlined } from '@ant-design/icons'
import { keyName } from '../samples/bank'
import { type Session } from './input'
import { point } from './changes'
import { Listen } from './Listen'
import { Wave } from './Wave'
import { Save } from './Save'

type Props = {
  session: Session
  open: boolean
  busy: boolean
  setBusy: (value: boolean) => void
  back: () => void
  finish: () => void
}

export function Compare({ session, open, busy, setBusy, back, finish }: Props) {
  const { edges, notes } = session
  const [ids, setIds] = useState(new Set<number>())
  const [filter, setFilter] = useState('全部')
  const [at, setAt] = useState<number | undefined>(edges[0]?.index)
  const [save, setSave] = useState(false)
  const picked = edges.filter((e) => ids.has(e.index))
  const list =
    filter === '全部'
      ? edges
      : filter === '同键连击'
        ? edges.filter((e) => e.repeated)
        : filter === '已选'
          ? picked
          : edges.filter((e) => e.amount >= 12)
  const index = Math.max(
    0,
    list.findIndex((e) => e.index === at),
  )
  const edge = list[index]
  if (save)
    return (
      <Save
        session={session}
        selected={picked}
        busy={busy}
        setBusy={setBusy}
        cancel={() => setSave(false)}
        finish={finish}
      />
    )
  return (
    <>
      <Flex justify="space-between" gap={8} align="center" wrap>
        <strong className="vocal-title">{session.source.song.title}</strong>
        <Popconfirm
          disabled={!picked.length}
          title="放弃本轮选择并返回？"
          okText="放弃选择"
          cancelText="继续复核"
          onConfirm={back}
        >
          <Button
            size="small"
            onClick={() => {
              if (!picked.length) back()
            }}
          >
            重新选曲
          </Button>
        </Popconfirm>
      </Flex>
      <Flex gap={10} align="center" wrap justify="space-between">
        <Segmented
          aria-label="筛选交界"
          options={['全部', '同键连击', '至少 12 毫秒', '已选']}
          value={filter}
          onChange={(v) => {
            setFilter(v)
            setAt(undefined)
          }}
        />
        <span>
          {edge ? index + 1 : 0} / {list.length} 处
        </span>
      </Flex>
      {edge ? (
        <>
          <Flex gap={8} align="center">
            <Button
              aria-label="上一处"
              icon={<LeftOutlined aria-hidden />}
              disabled={!index}
              onClick={() => setAt(list[index - 1]?.index)}
            />
            <Select
              aria-label="复核位置"
              className="vocal-position"
              showSearch={{ optionFilterProp: 'label' }}
              value={edge.index}
              onChange={setAt}
              options={list.map((e) => ({
                value: e.index,
                label:
                  (ids.has(e.index) ? '已选 · ' : '') +
                  point(notes[e.index]![0]) +
                  ' · ' +
                  keyName(notes[e.index - 1]![2]) +
                  ' → ' +
                  keyName(notes[e.index]![2]) +
                  ' · ' +
                  e.amount +
                  ' 毫秒',
              }))}
            />
            <Button
              aria-label="下一处"
              icon={<RightOutlined aria-hidden />}
              disabled={index === list.length - 1}
              onClick={() => setAt(list[index + 1]?.index)}
            />
          </Flex>
          <Wave session={session} edge={edge} />
          <Listen session={session} edge={edge} key={edge.index} open={open} />
        </>
      ) : (
        <p>此筛选下暂无交界，请切回「全部」查看。</p>
      )}
      <Flex className="vocal-actions" gap={10} align="center" justify="space-between" wrap>
        {edge ? (
          <Checkbox
            checked={ids.has(edge.index)}
            onChange={(event) => {
              const next = new Set(ids)
              if (event.target.checked) next.add(edge.index)
              else next.delete(edge.index)
              setIds(next)
            }}
          >
            采用此处调整
          </Checkbox>
        ) : (
          <span />
        )}
        <Flex align="center" gap={12}>
          <span>已选 {picked.length} 处</span>
          <Button type="primary" disabled={!picked.length} onClick={() => setSave(true)}>
            另存修订
          </Button>
        </Flex>
      </Flex>
    </>
  )
}
