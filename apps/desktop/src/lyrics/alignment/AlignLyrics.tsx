import { useEffect, useRef, useState } from 'react'
import { Button, Tooltip } from 'antd'
import { FieldTimeOutlined, LoadingOutlined, UndoOutlined } from '@ant-design/icons'
import { alignLyrics, type Source } from './run'

type Props = {
  source: Source
  text: string
  disabled: boolean
  lock: (busy: boolean) => void
  update: (text: string) => void
  error: (message: string) => void
}

export default function AlignLyrics({ source, text, disabled, lock, update, error }: Props) {
  const job = useRef<AbortController | null>(null)
  const [progress, setProgress] = useState<number>()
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

  async function start() {
    if (job.current) {
      job.current.abort()
      return
    }
    if (disabled) return
    error('')
    if (undo) {
      update(change.before)
      setChange(undefined)
      return
    }
    const lines = text
      .trim()
      .split(/\r?\n/)
      .filter((line) => line.trim())
    if (
      text.length > 65536 ||
      lines.some((line) => Array.from(line.trim()).length > 42 || !/\p{Script=Han}/u.test(line)) ||
      (text.match(/\p{Script=Han}/gu)?.length ?? 0) < 3
    ) {
      error('请保留至少三个汉字，每行一句中文歌词，最多 42 个字。')
      return
    }
    const request = new AbortController()
    job.current = request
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
        {busy ? '对齐中 ' + progress + '% · 取消' : undo ? '撤销对齐' : '按人声对齐'}
      </Button>
    </Tooltip>
  )
}
