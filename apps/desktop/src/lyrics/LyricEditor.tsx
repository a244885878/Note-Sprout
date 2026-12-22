import { useRef, useState } from 'react'
import { Button, Input, Modal } from 'antd'
import { FileTextOutlined, LinkOutlined } from '@ant-design/icons'
import type { Song } from '../library/catalog'
import { parseLines } from './timeline'

interface Props {
  song: Song
  raw: string
  save: (text: string) => void
  close: () => void
}

export default function LyricEditor({ song, raw, save, close }: Props) {
  const [text, setText] = useState(raw)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const file = useRef<HTMLInputElement>(null)

  async function load(selected: File) {
    setLoading(true)
    setError('')
    try {
      if (selected.size > 65536) throw new Error()
      const content = await selected.text()
      if (!content.trim()) throw new Error()
      setText(content)
    } catch {
      setError('请换一个非空、大小不超过 64 KB 的 TXT 或 LRC 文件。')
    } finally {
      setLoading(false)
    }
  }
  function submit() {
    try {
      parseLines(text, song)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '请检查歌词。')
      return
    }
    store(text.trim())
  }
  function store(value: string) {
    try {
      save(value)
    } catch {
      setError('浏览器无法保存，请检查本地存储权限或可用空间。')
    }
  }
  return (
    <Modal
      open
      onCancel={close}
      title={'《' + song.title + '》同步歌词'}
      className="lyric-editor"
      footer={[
        raw && (
          <Button key="reset" type="text" disabled={loading} onClick={() => store('')}>
            恢复默认
          </Button>
        ),
        <Button key="cancel" onClick={close}>
          取消
        </Button>,
        <Button key="save" type="primary" onClick={submit} disabled={loading}>
          保存歌词
        </Button>,
      ]}
    >
      <p>粘贴歌词，每行一句。纯文本按曲谱分配，LRC 按原速时间标记同步。</p>
      <div className="import-actions">
        <input
          type="file"
          ref={file}
          hidden
          accept=".txt,.lrc"
          onChange={(e) => {
            const selected = e.target.files?.[0]
            e.target.value = ''
            if (selected) void load(selected)
          }}
        />
        <Button
          icon={<FileTextOutlined aria-hidden="true" />}
          loading={loading}
          onClick={() => file.current?.click()}
        >
          选择 TXT / LRC
        </Button>
        {song.lyricPage && (
          <a href={song.lyricPage} target="_blank" rel="noopener noreferrer">
            <LinkOutlined /> 在 JOOX 查看歌词
          </a>
        )}
      </div>
      {song.practiceText && !text && (
        <Button
          type="link"
          className="use-sample"
          disabled={loading}
          onClick={() => {
            setError('')
            setText(song.practiceText!)
          }}
        >
          试用原创练唱词
        </Button>
      )}
      <Input.TextArea
        aria-label="歌词文本"
        autoFocus
        disabled={loading}
        rows={7}
        value={text}
        placeholder="在这里粘贴有权使用的歌词"
        onChange={(e) => {
          setText(e.target.value)
          setError('')
        }}
      />
      {error && <p role="alert">{error}</p>}
      <p>仅供个人学习。歌词只保存在当前浏览器，不会上传。</p>
    </Modal>
  )
}
