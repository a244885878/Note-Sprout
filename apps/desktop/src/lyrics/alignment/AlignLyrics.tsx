import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { Button, Checkbox, Tooltip } from 'antd'
import { FieldTimeOutlined, LoadingOutlined, UndoOutlined } from '@ant-design/icons'
import { alignLyrics, type Source } from './run'

export type Alignment = { automatic: boolean; forSave: () => Promise<string | undefined> }
type Props = {
  ref: Ref<Alignment>
  source: Source
  text: string
  disabled: boolean
  lock: (busy: boolean) => void
  update: (text: string) => void
  error: (message: string) => void
}

export default function AlignLyrics({ ref, source, text, disabled, lock, update, error }: Props) {
  const job = useRef<AbortController | null>(null)
  const [progress, setProgress] = useState<number>()
  const [automatic, setAutomatic] = useState(true)
  const [saving, setSaving] = useState(false)
  const [change, setChange] = useState<{ before: string; after: string }>()
  useEffect(
    () => () => {
      job.current?.abort()
      job.current = null
    },
    [],
  )
  const busy = progress !== undefined
  const undo = change && text === change.after
  const available = !/[[\]<>]/.test(text) && /\p{Script=Han}/u.test(text)
  const lines = text
    .trim()
    .split(/\r?\n/)
    .filter((line) => line.trim())
  const characters = text.match(/\p{Script=Han}/gu)?.length ?? 0
  const valid =
    text.length <= 65536 &&
    characters >= 3 &&
    lines.every((line) => Array.from(line.trim()).length <= 42 && /\p{Script=Han}/u.test(line))
  const offer = available && valid && lines.length >= 2 && characters >= 12

  // 保存时把逐字时间作为可丢弃的派生数据。模型不可用、证据不足或用户跳过时
  // 仍保存原文，展示按唱句估计的时间。用户主动要求预览的结果可照常撤销。
  useImperativeHandle(ref, () => ({
    automatic: offer && automatic,
    async forSave() {
      if (!offer || !automatic || job.current) return
      const request = new AbortController()
      job.current = request
      setSaving(true)
      setProgress(0)
      try {
        const result = await alignLyrics(source, text, request.signal, setProgress)
        if (!request.signal.aborted && result) return result
      } catch (reason) {
        if (job.current !== request) throw reason
      } finally {
        if (job.current === request) {
          job.current = null
          setProgress(undefined)
          setSaving(false)
        }
      }
    },
  }))

  async function start() {
    if (job.current) {
      job.current.abort()
      setAutomatic(false)
      return
    }
    if (disabled) return
    error('')
    if (undo) {
      update(change.before)
      setAutomatic(false)
      setChange(undefined)
      return
    }
    if (!valid) {
      error('请保留至少三个汉字，每行一句中文歌词，最多 42 个字。')
      return
    }
    const request = new AbortController()
    job.current = request
    setAutomatic(false)
    lock(true)
    setProgress(0)
    try {
      const result = await alignLyrics(source, text, request.signal, setProgress)
      if (request.signal.aborted) return
      if (result) {
        setChange({ before: text, after: result })
        update(result)
      } else error('歌词与这段人声匹配度较低，已保留原文。请检查歌词顺序或导入带时间的 LRC。')
    } catch {
      if (!request.signal.aborted)
        error('暂时无法读取本机音轨或载入对齐模型，已保留原文。请重试或导入 LRC。')
    } finally {
      if (job.current === request) {
        job.current = null
        setProgress(undefined)
        lock(false)
      }
    }
  }

  if (!available && !undo && !busy) return null
  return (
    <>
      {offer && !busy && (
        <Checkbox
          disabled={disabled}
          checked={automatic}
          onChange={(e) => setAutomatic(e.target.checked)}
        >
          保存时按人声对齐（首次约 60 MB）
        </Checkbox>
      )}
      <Tooltip
        title={
          busy
            ? '停止对齐并保留原文'
            : undo
              ? '恢复对齐前的歌词'
              : '根据分离的人声为中文歌词逐字标记时间，保存前可撤销。首次使用需下载约 60 MB 模型，音频和歌词仅在本机处理。'
        }
      >
        <Button
          disabled={disabled && !busy}
          onClick={start}
          icon={
            busy ? (
              <LoadingOutlined aria-hidden="true" />
            ) : undo ? (
              <UndoOutlined aria-hidden="true" />
            ) : (
              <FieldTimeOutlined aria-hidden="true" />
            )
          }
        >
          {busy
            ? '对齐中 ' + progress + '% · ' + (saving ? '跳过并保存原文' : '取消')
            : undo
              ? '撤销对齐'
              : offer && automatic
                ? '预览逐字时间'
                : '按人声对齐'}
        </Button>
      </Tooltip>
    </>
  )
}
