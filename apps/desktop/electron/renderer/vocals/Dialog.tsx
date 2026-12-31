import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Alert, Button, Flex, Modal, Segmented, Select } from 'antd'
import { AudioOutlined, UploadOutlined } from '@ant-design/icons'
import type { Song } from '../../../src/library/catalog/catalog'
import { useCollection } from '../../../src/collection/store/context'
import LocalUpload from '../../../src/importer/files/LocalUpload'
import { eligible } from './analysis/changes'
import { modes, subjects, summary, undo, type Mode, type Draft } from './review/draft'
import { StemPanel } from './compare/StemPanel'
import { Save } from './review/Save'
import { analyze, canRecover, prepare, type Session } from './review/input'
import { Compare } from './compare/Compare'
import './Dialog.scss'

const help: Record<Mode, string> = {
  syllables: '复听滑音多敲、同键漏击和换字。需有逐音表情。',
  boundary: '对照人声，逐处试听松键和落键。',
  layers: '对齐相似乐句，复听主旋律是否被和声盖住。',
  pitch: '逐音对照人声和琴键，固定原谱的时间和力度。',
}
const noChanges: Record<Mode, string> = {
  syllables: '未找到有足够依据的拆合位置，原谱保持不变。',
  layers: '没有找到可对照的异音或声部建议，原谱保持不变。',
  boundary: '未发现可调整的音符交界，原谱保持不变。',
  pitch: '未找到可复核的音，原谱保持不变。',
}

export default function Dialog({ current, close }: { current: Song; close: () => void }) {
  const { entries } = useCollection()
  const sources = entries.filter(eligible)
  const [id, setId] = useState(
    () => sources.find((row) => row.song === current)?.id ?? sources[0]?.id,
  )
  const source = sources.find((row) => row.id === id)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => setOpen(true), [])
  const [stems, setStems] = useState(false)
  const [session, setSession] = useState<Session>()
  const [draft, setDraft] = useState<Draft>()
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [confirm, holder] = Modal.useModal()
  const [asking, setAsking] = useState(false)
  const [mode, setMode] = useState<Mode>('boundary')
  const [file, setFile] = useState<File>()
  const [error, setError] = useState('')
  const [empty, setEmpty] = useState(false)
  const [pending, setPending] = useState(false)
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | undefined>(undefined)
  const validSource =
    !!source &&
    (!draft || (source.id === draft.source.id && source.revision === draft.source.revision))
  useEffect(() => () => request.current?.abort(), [open])
  function leave() {
    if (busy || asking) return
    if (!draft && !dirty) {
      setOpen(false)
      return
    }
    setAsking(true)
    confirm.confirm({
      title: '放弃尚未保存的调整？',
      content: '关闭后将清除本轮选择和内存草稿，原曲库保持不变。',
      centered: true,
      okText: '放弃调整',
      cancelText: '继续复核',
      okButtonProps: { danger: true },
      onOk() {
        setOpen(false)
      },
      afterClose() {
        setAsking(false)
      },
    })
  }
  function reset(input?: File) {
    setFile(input)
    setError('')
    setEmpty(false)
  }
  function stage(next?: Draft) {
    setDirty(false)
    setSession(undefined)
    setDraft(next)
    reset(file)
    setMode(modes.find((m) => !next?.history.some((s) => s.mode === m)) ?? 'boundary')
  }
  function rewind() {
    if (!draft) return
    const last = draft.history.at(-1)!
    stage(undo(draft))
    setMode(last.mode)
  }
  async function start() {
    if (!source || request.current || !validSource) return
    const task = new AbortController()
    request.current = task
    setPending(true)
    reset(file)
    try {
      const data = draft
        ? await analyze(draft, mode, task.signal)
        : await prepare(source, file, task.signal, mode)
      task.signal.throwIfAborted()
      if (!data.items.length) setEmpty(true)
      else setSession(data)
    } catch (e) {
      if (!task.signal.aborted)
        setError(
          e instanceof Error &&
            !(e instanceof DOMException) &&
            !e.message.includes('Error invoking')
            ? e.message
            : '未能复核这份人声，请检查文件后重试。',
        )
    } finally {
      request.current = undefined
      setPending(false)
    }
  }
  const finish = () => setOpen(false)
  return (
    <Modal
      className="music-dialog vocal-review"
      centered
      open={open}
      footer={null}
      mask={{ closable: false }}
      closable={!busy}
      keyboard={!busy}
      onCancel={leave}
      afterClose={close}
      width="min(43rem, 94vw)"
      title={
        <div className="collection-heading">
          <AudioOutlined aria-hidden />
          人声复核
        </div>
      }
    >
      <div className="vocal-review-body">
        {holder}
        {stems && source ? (
          <StemPanel source={source} file={file} back={() => setStems(false)} open={open} />
        ) : draft && saving ? (
          <Save
            draft={draft}
            busy={busy}
            setBusy={setBusy}
            finish={finish}
            cancel={() => setSaving(false)}
          />
        ) : session ? (
          <Compare
            session={session}
            open={open && !asking}
            stage={stage}
            dirty={setDirty}
            busy={busy}
            setBusy={setBusy}
            back={() => {
              setSession(undefined)
              setDirty(false)
            }}
            finish={finish}
          />
        ) : !sources.length && !draft ? (
          <p>
            曲库里还没有可复核的谱。请添加带逐音时间的音芽 JSON 曲谱，或导入录音并完成人声分轨。
          </p>
        ) : (
          <>
            {draft && (
              <Flex vertical gap={10} className="vocal-draft">
                <Flex align="center" gap={8} justify="space-between" wrap>
                  <strong>内存草稿 · {draft.source.song.title}</strong>
                  <Button size="small" disabled={pending} onClick={rewind}>
                    撤回上一步
                  </Button>
                </Flex>
                <div>{summary(draft)}</div>
                <p>下一项将复核当前草稿。所有调整最终保存为一份副本。</p>
                {!validSource && (
                  <Alert type="warning" showIcon title="原谱已变动，请撤回草稿后重新选择。" />
                )}
              </Flex>
            )}
            <div className="vocal-row">
              复核项目
              <Segmented
                aria-label="复核项目"
                value={mode}
                disabled={pending}
                options={modes.map((value) => ({
                  value,
                  label: subjects[value],
                  disabled: draft?.history.some((s) => s.mode === value),
                }))}
                onChange={(value: Mode) => {
                  setMode(value)
                  reset(file)
                }}
              />
            </div>
            <p>
              {help[mode]}
              {!draft && '选中的调整另存为副本。'}
            </p>
            {!draft && (
              <>
                <label className="vocal-row">
                  复核曲目
                  <Select
                    className="vocal-position"
                    aria-label="复核曲目"
                    value={source?.id}
                    disabled={pending}
                    showSearch={{ optionFilterProp: 'label' }}
                    options={sources.map((row) => ({ value: row.id, label: row.song.title }))}
                    onChange={(value) => {
                      setId(value)
                      reset()
                    }}
                  />
                </label>
                <Flex vertical gap={10} className="vocal-input">
                  <strong>
                    {file
                      ? file.name
                      : source && canRecover(source)
                        ? '使用本机原录音和伴奏恢复人声'
                        : '需要单独的人声轨'}
                  </strong>
                  <p>
                    人声 WAV 请与谱面从同一时刻开始，保留曲首空白。仅在本机分析，不保存人声文件。
                  </p>
                  <Flex gap={8} align="center" wrap>
                    <LocalUpload
                      accept=".wav"
                      disabled={pending}
                      onFiles={(files) => reset(files[0])}
                    >
                      <Button disabled={pending} icon={<UploadOutlined aria-hidden />}>
                        {file ? '替换人声' : '选择人声 WAV'}
                      </Button>
                    </LocalUpload>
                    {file && (
                      <Button type="text" disabled={pending} onClick={() => reset()}>
                        {source && canRecover(source) ? '改用本机录音' : '清除人声'}
                      </Button>
                    )}
                  </Flex>
                </Flex>
              </>
            )}
            {error && <Alert type="error" title={error} showIcon />}
            {empty && <Alert type="info" title={noChanges[mode]} showIcon />}
            <Flex justify="end" gap={8}>
              {!draft && !pending && (
                <Button disabled={!source} onClick={() => setStems(true)}>
                  分轨对照
                </Button>
              )}
              {pending && <Button onClick={() => request.current?.abort()}>取消复核</Button>}
              {draft && !pending && (
                <Button disabled={!validSource} onClick={() => setSaving(true)}>
                  另存草稿
                </Button>
              )}
              <Button
                type="primary"
                aria-label="开始复核"
                loading={pending}
                onClick={() => void start()}
                disabled={!validSource || !source || (!draft && !file && !canRecover(source))}
              >
                开始复核
              </Button>
            </Flex>
          </>
        )}
      </div>
    </Modal>
  )
}
