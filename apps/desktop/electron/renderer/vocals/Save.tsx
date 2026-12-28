import { useState } from 'react'
import { Alert, Button, Checkbox, Flex, Input } from 'antd'
import { useCollection } from '../../../src/collection/context'
import { copyTitle } from '../../../src/importer/definition'
import { fileKey } from '../../../src/importer/fileKey'
import { applyEdits, revisedScore, type Item } from './changes'
import { pitchGrid } from './pitch'
import type { Session } from './input'

type Props = {
  session: Session
  selected: Item[]
  busy: boolean
  setBusy: (busy: boolean) => void
  cancel: () => void
  finish: () => void
}
export function Save({ session, selected, busy, setBusy, cancel, finish }: Props) {
  const { entries, add, ready } = useCollection()
  const { source, backing, notes } = session
  const [title, setTitle] = useState(() =>
    copyTitle(
      source.song.title,
      entries.map((e) => e.song.title),
    ),
  )
  const [keep, setKeep] = useState(!!backing)
  const pitched = session.mode === 'pitch' || session.mode === 'layers'
  const count = selected.reduce(
    (n, item) => (item.kind === 'syllables' ? n + item.notes.length - item.span : n),
    notes.length,
  )
  const [matching] = useState(() =>
    pitched ? pitchGrid(source.data.sheet, notes, applyEdits(notes, selected)).count : 0,
  )
  const [sync, setSync] = useState(!!matching && !source.data.sheet.title)
  const [error, setError] = useState('')
  async function save() {
    if (busy || !title.trim() || !ready) return
    setBusy(true)
    setError('')
    try {
      if (!entries.some((e) => e.id === source.id && e.revision === source.revision))
        throw new Error('曲库中的原谱已变动，请返回并重新选择。')
      const data = revisedScore(source.data, notes, selected, title.trim(), keep, sync)
      const key = await fileKey(
        new Blob([
          JSON.stringify([
            'vocal-review',
            source.id,
            source.revision,
            data.sheet.phrasing,
            keep,
            ...(sync ? ['sync'] : []),
          ]),
        ]),
        new AbortController().signal,
      )
      await add(data, source.raw, {
        fileKey: key,
        aligned: source.aligned,
        backing: keep ? backing : undefined,
      })
      finish()
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存未完成，请重试。')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Flex vertical gap={14} className="vocal-save">
      <strong>另存修订 · {selected.length} 处</strong>
      <p>
        {session.mode === 'syllables'
          ? '示范音将从 ' +
            notes.length +
            ' 个变为 ' +
            count +
            ' 个，按组保留新的时间、力度和表情。练习谱、和弦与歌词不变。'
          : pitched
            ? '只调整选中的示范音高，保留原有时间、力度、和弦和歌词。'
            : '只调整示范的逐音时间。保留原有谱面、和弦和歌词。'}
        不复制原唱或人声文件。
      </p>
      <label>
        副本曲名
        <Input
          aria-label="副本曲名"
          disabled={busy}
          maxLength={30}
          showCount
          value={title}
          onChange={(event) => {
            setTitle(event.target.value)
            setError('')
          }}
          onPressEnter={() => void save()}
        />
      </label>
      {pitched &&
        (matching ? (
          <Checkbox
            checked={sync}
            onChange={(event) => setSync(event.target.checked)}
            disabled={busy}
          >
            同步更新练习谱中与原音相符的 {matching} 个键位
          </Checkbox>
        ) : (
          <p>练习谱没有可同步的匹配键位，保留原有谱面。</p>
        ))}
      {backing && (
        <Checkbox
          disabled={busy}
          checked={keep}
          onChange={(event) => setKeep(event.target.checked)}
        >
          副本保留去人声伴奏（约 {(backing.size / 1e6).toFixed(1)} MB）
        </Checkbox>
      )}
      {error && <Alert showIcon type="error" title={error} />}
      <Flex justify="end" gap={8}>
        <Button disabled={busy} onClick={cancel}>
          返回复核
        </Button>
        <Button
          type="primary"
          aria-label="保存副本"
          loading={busy}
          disabled={!title.trim() || !ready}
          onClick={() => void save()}
        >
          保存副本
        </Button>
      </Flex>
    </Flex>
  )
}
