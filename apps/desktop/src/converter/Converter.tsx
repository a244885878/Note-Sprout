import { useRef, useState } from 'react'
import { Button, Modal, Select, Progress } from 'antd'
import { FolderOpenOutlined, FileOutlined } from '@ant-design/icons'
import LocalUpload from '../importer/LocalUpload'
import { musicFiles } from '../importer/read'
import { read, type Input } from '../../../../tools/converter/src/score'
import { offline } from '../../../../tools/converter/src/save'
import Editor from './Editor'

type Mode = Parameters<typeof read>[2]
const modes: { label: string; value: Mode }[] = [
  { label: '自动', value: 'auto' },
  { label: '歌曲分轨', value: 'song' },
  { label: '独奏 / 哼唱', value: 'solo' },
]
const tips = {
  auto: '自动模式下，清晰的单旋律可跳过分轨。首次分轨需加载约 186 MB。',
  song: '分离人声与伴奏，再识别人声旋律。首次分轨需加载约 186 MB。',
  solo: '直接识别单旋律，跳过分轨。适合清唱、哼唱和独奏。',
}

export default function Converter() {
  const [mode, setMode] = useState<Mode>(offline ? 'solo' : 'auto')
  const [item, setItem] = useState<{ file: File; input: Input; id: number }>()
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [drag, setDrag] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState(false)
  const [request, setRequest] = useState<AbortController>()
  const [percent, setPercent] = useState<number>()
  const [modal, holder] = Modal.useModal()
  const stopPreview = useRef<() => void>(null)
  const open = useRef<HTMLButtonElement>(null)
  const busy = !!request || saving

  async function discard(action: string) {
    if (!dirty) return true
    return await modal.confirm({
      title: action + '？',
      content: '未保存的校对内容将丢失。',
      okText: action,
      cancelText: '保留修改',
      okButtonProps: { danger: true },
    })
  }

  async function load(files: File[], next = mode) {
    if (busy) return
    const file = files[0]
    if (!file || files.length !== 1) {
      setError(true)
      setStatus('请一次选择一首曲子。')
      return
    }
    if (!(await discard(next === mode ? '更换文件' : '重新识别'))) return
    const token = new AbortController()
    stopPreview.current?.()
    setRequest(token)
    setError(false)
    setPercent(undefined)
    setStatus('正在本机分析 ' + file.name + '…')
    try {
      const input = await read(file, token.signal, next, (value) => {
        if (token.signal.aborted) return
        setPercent(value)
        setStatus(
          value < 14
            ? '正在加载分轨模型…'
            : value < 97
              ? '正在本机分离人声与伴奏，可能需要几分钟'
              : '正在识别音符与和弦…',
        )
      })
      token.signal.throwIfAborted()
      setMode(next)
      setItem({ file, input, id: (item?.id ?? 0) + 1 })
      setDirty(false)
      setStatus('')
    } catch (reason) {
      setError(!token.signal.aborted)
      setStatus(
        token.signal.aborted
          ? '已取消读取。'
          : reason instanceof Error && !(reason instanceof DOMException)
            ? reason.message
            : '无法读取，请检查文件后重试。',
      )
    } finally {
      setPercent(undefined)
      setRequest(undefined)
    }
  }
  async function remove() {
    if (busy || !(await discard('移除文件'))) return
    setItem(undefined)
    setDirty(false)
    setStatus('')
    open.current?.focus()
  }

  return (
    <>
      {holder}
      <section
        id="drop"
        className={drag ? 'over' : ''}
        data-loaded={item ? 'true' : undefined}
        onDragOver={(e) => {
          e.preventDefault()
          setDrag(!busy)
        }}
        onDragLeave={() => setDrag(false)}
        onDropCapture={(e) => {
          e.stopPropagation()
          e.preventDefault()
          setDrag(false)
          void load(Array.from(e.dataTransfer.files))
        }}
      >
        {item && (
          <div className="file-line">
            <span className="file-note">
              <FileOutlined />
            </span>
            <p id="fileName">
              {item.file.name} · {(item.file.size / 1048576).toFixed(2)} MB
            </p>
          </div>
        )}
        <h1>转谱工具</h1>
        <p className="intro">拖入曲谱或录音，逐音试听，做一份自己的练习谱。</p>
        <div className="upload-actions">
          <LocalUpload accept={musicFiles} disabled={busy} onFiles={load}>
            <Button
              size="large"
              ref={open}
              type="primary"
              id="open"
              icon={<FolderOpenOutlined />}
              disabled={busy}
            >
              {item ? '更换文件' : '选择曲谱或音频'}
            </Button>
          </LocalUpload>
          {request && (
            <Button id="cancel" onClick={() => request.abort()}>
              取消读取
            </Button>
          )}
          {item && (
            <Button id="remove" disabled={busy} onClick={remove}>
              移除文件
            </Button>
          )}
          {!offline && (
            <div className="focus">
              <label htmlFor="focus">音频识别</label>
              <Select<Mode>
                id="focus"
                aria-label="音频识别"
                value={mode}
                options={modes}
                disabled={busy}
                size="large"
                virtual={false}
                onChange={(next) => {
                  if (item?.input.audio) void load([item.file], next)
                  else setMode(next)
                }}
              />
            </div>
          )}
        </div>
        <p id="modeTip" className="sub">
          {offline
            ? '离线版适合独奏和哼唱。要分离人声与伴奏，请从音芽网页打开转谱工具。'
            : tips[mode]}
        </p>
      </section>
      <p id="status" role="status" data-error={error}>
        {status}
      </p>
      {percent !== undefined && <Progress percent={percent} />}
      {item && (
        <Editor
          ref={stopPreview}
          key={item.id}
          input={item.input}
          recording={item.input.audio ? item.file : undefined}
          dirty={dirty}
          setDirty={setDirty}
          saving={saving}
          setSaving={setSaving}
          loading={!!request}
          discard={discard}
        />
      )}
    </>
  )
}
