import { useState } from 'react'
import { Alert, Button, Checkbox, Flex, Popconfirm, Segmented, Select } from 'antd'
import { LeftOutlined, RightOutlined } from '@ant-design/icons'
import { keyName } from '../../samples/bank'
import { type Session } from '../review/input'
import { changeable, point, type Item } from '../analysis/changes'
import { pendingPitch } from '../analysis/pitch'
import { PitchPanel } from './PitchPanel'
import { Trace } from '../review/Trace'
import { LayerPanel } from './LayerPanel'
import { GroupPanel } from './GroupPanel'
import { Listen } from '../audio/Listen'
import { Wave } from '../audio/Wave'
import { Save } from '../review/Save'
import { append, modes, type Draft } from '../review/draft'

type Props = {
  session: Session
  open: boolean
  busy: boolean
  setBusy: (value: boolean) => void
  back: () => void
  finish: () => void
  stage: (draft: Draft) => void
  dirty: (picked: boolean) => void
}

export function Compare({ session, open, busy, setBusy, back, finish, stage, dirty }: Props) {
  const { items, notes } = session
  const layered = session.mode === 'layers'
  const grouped = session.mode === 'syllables'
  const pitched = layered || session.mode === 'pitch'
  const options = grouped
    ? [
        '全部',
        '拆音',
        '合音',
        ...(items.some((item) => item.kind === 'syllables' && item.shape === '移位')
          ? ['移位']
          : []),
        '同键连击',
        '已选',
      ]
    : layered
      ? ['全部', '建议换键', '八度', '只复听', '已选']
      : pitched
        ? ['全部', '建议换键', '八度', '待确认', '已选']
        : ['全部', '同键连击', '至少 12 毫秒', '已选']
  function label(item: Item) {
    const i = item.index
    const prefix = (ids.has(i) ? '已选 · ' : '') + point(notes[i]![0]) + ' · '
    if (item.kind === 'syllables')
      return (
        (ids.has(i) ? '已选 · ' : '') +
        point(item.trigger) +
        ' · ' +
        item.shape +
        ' · ' +
        item.span +
        ' 次 → ' +
        item.notes.length +
        ' 次'
      )
    if (item.kind === 'layers')
      return (
        prefix +
        keyName(item.key) +
        (changeable(item) ? ' → ' + keyName(item.target) : ' · 只复听') +
        (item.references.length ? ' · ' + item.references.length + ' 处参照' : '')
      )
    if (item.kind === 'pitch')
      return (
        prefix +
        keyName(item.key) +
        (changeable(item)
          ? ' → ' + keyName(item.target)
          : pendingPitch(item)
            ? ' · 待确认'
            : ' · 保留')
      )
    return (
      prefix +
      keyName(notes[i - 1]![2]) +
      ' → ' +
      keyName(notes[i]![2]) +
      ' · ' +
      item.amount +
      ' 毫秒'
    )
  }
  const [ids, setIds] = useState(new Set<number>())
  const [filter, setFilter] = useState(pitched && items.some(changeable) ? '建议换键' : '全部')
  const [at, setAt] = useState<number | undefined>()
  const [save, setSave] = useState<Draft>()
  const [error, setError] = useState('')
  function proceed(toDraft: boolean) {
    try {
      const draft = append(session, picked)
      setError('')
      if (toDraft) stage(draft)
      else setSave(draft)
    } catch (e) {
      setError(e instanceof Error ? e.message : '未能准备修订，请重试。')
    }
  }
  const picked = items.filter((e) => ids.has(e.index))
  const list = items.filter((item) => {
    if (filter === '全部') return true
    if (filter === '已选') return ids.has(item.index)
    if (item.kind === 'syllables')
      return filter === '同键连击' ? item.repeated : item.shape === filter
    if (item.kind === 'boundary') return filter === '同键连击' ? item.repeated : item.amount >= 12
    if (filter === '建议换键') return changeable(item)
    if (filter === '八度') return Math.abs(item.key - item.target) === 12
    return item.kind === 'layers' ? !changeable(item) : pendingPitch(item)
  })
  const index = Math.max(
    0,
    list.findIndex((e) => e.index === at),
  )
  const edge = list[index]
  if (save)
    return (
      <Save
        draft={save}
        busy={busy}
        setBusy={setBusy}
        cancel={() => setSave(undefined)}
        finish={finish}
      />
    )
  return (
    <>
      <Flex justify="space-between" gap={8} align="center" wrap>
        <strong className="vocal-title">
          {session.source.song.title}
          {grouped ? ' · 拆音合音' : layered ? ' · 叠唱' : pitched ? ' · 音高' : ''}
        </strong>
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
            {session.history.length ? '返回草稿' : '重新选曲'}
          </Button>
        </Popconfirm>
      </Flex>
      <Flex gap={10} align="center" wrap justify="space-between">
        <Segmented
          aria-label={
            grouped ? '筛选拆合' : layered ? '筛选叠唱' : pitched ? '筛选音高' : '筛选交界'
          }
          options={options}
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
                label: label(e),
              }))}
            />
            <Button
              aria-label="下一处"
              icon={<RightOutlined aria-hidden />}
              disabled={index === list.length - 1}
              onClick={() => setAt(list[index + 1]?.index)}
            />
          </Flex>
          {edge.kind === 'layers' ? (
            <LayerPanel key={edge.index} session={session} item={edge} open={open} />
          ) : (
            <>
              {edge.kind === 'syllables' ? (
                <GroupPanel item={edge} session={session} />
              ) : edge.kind === 'boundary' ? (
                <Wave session={session} edge={edge} />
              ) : (
                <PitchPanel item={edge} note={notes[edge.index]!} />
              )}
              <Listen session={session} edge={edge} key={edge.index} open={open} />
            </>
          )}
        </>
      ) : (
        <p>此筛选下没有可复核的位置，请切回「全部」查看。</p>
      )}
      {session.mode === 'pitch' && (
        <Trace
          session={session}
          pitch={edge?.kind === 'pitch' ? edge : undefined}
          open={open}
          jump={(i) => {
            setFilter('全部')
            setAt(i)
          }}
        />
      )}
      {error && <Alert type="error" title={error} showIcon />}
      <Flex className="vocal-actions" gap={10} align="center" justify="space-between" wrap>
        {edge && changeable(edge) ? (
          <Checkbox
            checked={ids.has(edge.index)}
            onChange={(event) => {
              const next = new Set(ids)
              if (event.target.checked) next.add(edge.index)
              else next.delete(edge.index)
              setIds(next)
              dirty(next.size > 0)
              setError('')
            }}
          >
            采用此处调整
          </Checkbox>
        ) : (
          <span />
        )}
        <Flex align="center" gap={12}>
          <span>已选 {picked.length} 处</span>
          {session.history.length + 1 < modes.length && (
            <Button disabled={!picked.length} onClick={() => proceed(true)}>
              加入草稿
            </Button>
          )}
          <Button type="primary" disabled={!picked.length} onClick={() => proceed(false)}>
            另存修订
          </Button>
        </Flex>
      </Flex>
    </>
  )
}
