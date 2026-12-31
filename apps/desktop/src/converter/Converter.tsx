import {
  audioModes as modes,
  audioPercent,
  audioStage,
  audioTip,
  downloadSize,
  type AudioProgress,
} from '../importer/files/audioModes'
import { useRef, useState } from 'react'
import { Button, Modal, Select, Progress } from 'antd'
import { FolderOpenOutlined, FileOutlined } from '@ant-design/icons'
import LocalUpload from '../importer/files/LocalUpload'
import { musicFiles } from '../importer/files/read'
import { read, type Input } from '../../../../tools/converter/src/score'
import { offline } from '../../../../tools/converter/src/save'
import Editor from './Editor'

type Mode = Parameters<typeof read>[2]
export default function Converter() {
  const [mode, setMode] = useState<Mode>(offline ? 'solo' : 'auto')
  const [item, setItem] = useState<{ file: File; input: Input; id: number }>()
  const [dirty, setDirty] = useState(false)
  const edited = useRef(false)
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

  async function discard(action: string, retry = false) {
    if (!dirty && !(retry && edited.current)) return true
    return await modal.confirm({
      title: action + '？',
      content: retry
        ? '复核成功后会替换当前页面的校对内容。已存入曲库的版本会保留。'
        : '未保存的校对内容将丢失。',
      okText: action,
      cancelText: '保留修改',
      okButtonProps: { danger: true },
    })
  }

  async function load(files: File[], next = mode, retry?: Input['retryReview']) {
    if (busy) return
    const file = files[0]
    if (!file || files.length !== 1) {
      setError(true)
      setStatus('请一次选择一首曲子。')
      return
    }
    if (!(await discard(retry ? '重试复核' : next === mode ? '更换文件' : '重新识别', !!retry)))
      return
    const token = new AbortController()
    stopPreview.current?.()
    setRequest(token)
    setError(false)
    setPercent(undefined)
    setStatus(retry ? '正在准备复核…' : '正在本机分析 ' + file.name + '…')
    try {
      const progress = (value: AudioProgress) => {
        if (token.signal.aborted) return
        setPercent(audioPercent(value))
        const size = downloadSize(value)
        setStatus(audioStage(value) + (size ? ' · ' + size : '…'))
      }
      const input = retry
        ? await retry(token.signal, progress)
        : await read(file, token.signal, next, progress)
      token.signal.throwIfAborted()
      if (retry && input.retryReview) {
        setStatus('复核仍未完成，已保留当前曲谱和校对内容。')
        return
      }
      setMode(next)
      setItem({ file, input, id: (item?.id ?? 0) + 1 })
      edited.current = false
      setDirty(false)
      setStatus(retry ? '旋律复核完成。' : '')
    } catch (reason) {
      setError(!token.signal.aborted)
      setStatus(
        token.signal.aborted
          ? retry
            ? '已取消复核，当前曲谱保持不变。'
            : '已取消读取。'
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
    edited.current = false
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
              icon={<FolderOpenOutlined aria-hidden="true" />}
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
            ? '离线版适合独奏和哼唱。要分离人声或主奏，请从音芽网页打开转谱工具。'
            : audioTip(mode)}
        </p>
      </section>
      <p id="status" role="status" data-error={error}>
        {status}
      </p>
      {!request && item?.input.retryReview && (
        <p className="sub" role="status">
          {item.input.reviewNotice}
          <Button
            type="link"
            disabled={busy}
            onClick={() => void load([item.file], mode, item.input.retryReview)}
          >
            重试复核
          </Button>
        </p>
      )}
      {percent !== undefined && <Progress percent={percent} />}
      {item && (
        <Editor
          ref={stopPreview}
          key={item.id}
          input={item.input}
          recording={item.input.audio ? item.file : undefined}
          dirty={dirty}
          setDirty={(value) => {
            if (value) edited.current = true
            setDirty(value)
          }}
          saving={saving}
          setSaving={setSaving}
          loading={!!request}
          discard={discard}
        />
      )}
    </>
  )
}
