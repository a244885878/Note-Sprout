import { useRef, useState } from 'react'
import { Button, Input, Modal } from 'antd'
import { EditOutlined, LinkOutlined } from '@ant-design/icons'
import type { Song } from '../library/catalog'
import { parseLines } from './timeline'
import { readWords, lyricFiles } from '../importer/read'
import { embeddedText, measureWords, savedText } from './source'
import ImportLyrics from './ImportLyrics'

interface Props {
  song: Song
  raw: string
  measure?: number
  save: (text: string) => Promise<void>
  close: () => void
}

export default function LyricEditor({ song, raw, save, close, measure }: Props) {
  // 保留打开时对应的曲目版本，其他标签页的更新不能覆盖本次草稿的保存条件。
  const [{ saveDraft, initial, defaults }] = useState(() => ({
    saveDraft: save,
    initial: raw,
    defaults: embeddedText(song),
  }))
  const [text, setText] = useState(initial || defaults)
  const bars = measureWords(song, text)
  const numbers = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const file = useRef<HTMLInputElement>(null)

  async function load(selected: File) {
    setLoading(true)
    setError('')
    try {
      setText(await readWords(selected))
    } catch (reason) {
      setError(
        reason instanceof Error && !(reason instanceof DOMException)
          ? reason.message
          : '读取歌词失败，请重新选择文件。',
      )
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
    if (text === (initial || defaults)) return close()
    void store(savedText(song, text))
  }
  async function store(value: string) {
    if (loading) return
    setLoading(true)
    try {
      await saveDraft(value)
      close()
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : '浏览器无法保存，请检查本地存储权限或可用空间。',
      )
      setLoading(false)
    }
  }
  return (
    <Modal
      open
      onCancel={loading ? undefined : close}
      closable={!loading}
      centered
      width="min(48rem, 94vw)"
      mask={{ closable: false }}
      title={
        <div className="collection-heading">
          <EditOutlined aria-hidden="true" />
          同步歌词
          <small title={song.title}>《{song.title}》</small>
        </div>
      }
      className="music-dialog lyric-editor"
      footer={[
        initial && (
          <Button
            key="reset"
            className="reset-lyrics"
            type="text"
            disabled={loading}
            onClick={() => store('')}
          >
            {defaults ? '恢复默认' : '清除歌词'}
          </Button>
        ),
        <Button key="cancel" disabled={loading} onClick={close}>
          取消
        </Button>,
        <Button key="save" type="primary" onClick={submit} disabled={loading}>
          保存歌词
        </Button>,
      ]}
    >
      <div className="lyric-tools">
        <input
          type="file"
          ref={file}
          hidden
          accept={lyricFiles}
          onChange={(e) => {
            const selected = e.target.files?.[0]
            e.target.value = ''
            if (selected) void load(selected)
          }}
        />
        <ImportLyrics disabled={loading} onClick={() => file.current?.click()} />
        {song.lyricPage && (
          <a href={song.lyricPage} target="_blank" rel="noopener noreferrer">
            <LinkOutlined /> 在 JOOX 查看歌词
          </a>
        )}
        {song.practiceText && (!text || (!initial && text === defaults)) && (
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
      </div>
      <p className="lyric-help" id="lyric-help">
        {bars
          ? '每行对应一小节，保留空行可以让后面的歌词留在原位。'
          : '每行一句，纯文本自动分配到曲谱。LRC 按原速时间标记同步。'}
      </p>
      <div className="lyric-page">
        {bars && (
          <div className="bar-numbers" ref={numbers} aria-hidden="true">
            {bars.map((_, i) => i + 1).join('\n')}
          </div>
        )}
        <Input.TextArea
          aria-label="歌词文本"
          aria-describedby="lyric-help"
          status={error ? 'error' : undefined}
          wrap={bars ? 'off' : 'soft'}
          onScroll={(e) => {
            if (numbers.current) numbers.current.scrollTop = e.currentTarget.scrollTop
          }}
          onFocus={(event) => {
            if (measure && bars && text === (initial || defaults) && !event.target.selectionStart) {
              const caret = bars.slice(0, measure - 1).join('\n').length + (measure > 1 ? 1 : 0)
              event.target.setSelectionRange(caret, caret)
              event.target.scrollTop = Math.max(
                0,
                (measure - 3) * parseFloat(getComputedStyle(event.target).lineHeight),
              )
            }
          }}
          autoFocus
          disabled={loading}
          value={text}
          placeholder="在这里粘贴有权使用的歌词"
          onChange={(e) => {
            setText(e.target.value)
            setError('')
          }}
        />
      </div>
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        <p className="lyric-notice">仅供个人学习，修改只保存在当前浏览器。</p>
      )}
    </Modal>
  )
}
