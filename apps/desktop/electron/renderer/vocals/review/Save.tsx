import { useState } from 'react'
import { Alert, Button, Checkbox, Flex, Input } from 'antd'
import { useCollection } from '../../../../src/collection/store/context'
import { copyTitle } from '../../../../src/importer/files/definition'
import { fileKey } from '../../../../src/importer/files/fileKey'
import { matchedGrid, summary, type Draft } from './draft'

type Props = {
  draft: Draft
  busy: boolean
  setBusy: (busy: boolean) => void
  cancel: () => void
  finish: () => void
}
export function Save({ draft, busy, setBusy, cancel, finish }: Props) {
  const { entries, add, ready } = useCollection()
  const { backing, history } = draft
  const { source, notes } = history[0]!
  const selected = history.reduce((n, step) => n + step.count, 0)
  const [title, setTitle] = useState(() =>
    copyTitle(
      source.song.title,
      entries.map((e) => e.song.title),
    ),
  )
  const [keep, setKeep] = useState(!!backing)
  const pitched = history.some((step) => step.mode === 'pitch' || step.mode === 'layers')
  const [grid] = useState(() => matchedGrid(draft))
  const matching = grid.count
  const [sync, setSync] = useState(!!matching && !source.data.sheet.title)
  const [error, setError] = useState('')
  async function save() {
    if (busy || !title.trim() || !ready) return
    setBusy(true)
    setError('')
    try {
      if (!entries.some((e) => e.id === source.id && e.revision === source.revision))
        throw new Error('曲库中的原谱已变动，请返回并重新选择。')
      const result = draft.source.data
      const data = {
        ...result,
        title: title.trim(),
        backing: keep,
        sheet: {
          ...result.sheet,
          title: title.trim(),
          sections: sync ? grid.sections : result.sheet.sections,
        },
      }
      const key = await fileKey(
        new Blob([
          JSON.stringify([
            'vocal-review',
            source.id,
            source.revision,
            draft.notes,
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
      <strong>另存修订 · {selected} 处</strong>
      <div className="vocal-draft">
        <strong>{summary(draft)}</strong>
        <p>
          {notes.length === draft.notes.length
            ? '保留 ' + notes.length + ' 个示范音。'
            : '示范音从 ' + notes.length + ' 个变为 ' + draft.notes.length + ' 个。'}
          保留和弦和歌词，不复制原唱或人声文件。
        </p>
      </div>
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
