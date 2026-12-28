import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Alert, Button, Flex, Modal, Segmented, Select } from 'antd'
import { AudioOutlined, UploadOutlined } from '@ant-design/icons'
import type { Song } from '../../../src/library/catalog'
import { useCollection } from '../../../src/collection/context'
import LocalUpload from '../../../src/importer/LocalUpload'
import { eligible, type Item } from './changes'
import { canRecover, prepare, type Session } from './input'
import { Compare } from './Compare'
import './vocals.css'

export default function Dialog({ current, close }: { current: Song; close: () => void }) {
  const { entries } = useCollection()
  const sources = entries.filter(eligible)
  const [id, setId] = useState(
    () => sources.find((row) => row.song === current)?.id ?? sources[0]?.id,
  )
  const source = sources.find((row) => row.id === id)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => setOpen(true), [])
  const [session, setSession] = useState<Session>()
  const [mode, setMode] = useState<Item['kind']>('boundary')
  const [file, setFile] = useState<File>()
  const [error, setError] = useState('')
  const [empty, setEmpty] = useState(false)
  const [pending, setPending] = useState(false)
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | undefined>(undefined)
  function reset(input?: File) {
    setFile(input)
    setError('')
    setEmpty(false)
  }
  useEffect(() => () => request.current?.abort(), [open])
  async function start() {
    if (!source || request.current) return
    const task = new AbortController()
    request.current = task
    setPending(true)
    setEmpty(false)
    setError('')
    try {
      const data = await prepare(source, file, task.signal, mode)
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
  return (
    <Modal
      className="music-dialog vocal-review"
      centered
      open={open}
      footer={null}
      mask={{ closable: false }}
      closable={!busy}
      keyboard={!busy}
      onCancel={() => {
        if (!busy) setOpen(false)
      }}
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
        {session ? (
          <Compare
            session={session}
            open={open}
            busy={busy}
            setBusy={setBusy}
            back={() => setSession(undefined)}
            finish={() => setOpen(false)}
          />
        ) : !sources.length ? (
          <p>
            曲库里还没有可复核的谱。请添加带逐音时间的音芽 JSON 曲谱，或导入录音并完成人声分轨。
          </p>
        ) : (
          <>
            <div className="vocal-row">
              复核项目
              <Segmented
                aria-label="复核项目"
                value={mode}
                disabled={pending}
                options={[
                  { label: '音符交界', value: 'boundary' },
                  { label: '音高', value: 'pitch' },
                  { label: '叠唱', value: 'layers' },
                  { label: '拆音合音', value: 'syllables' },
                ]}
                onChange={(value: Item['kind']) => {
                  setMode(value)
                  reset(file)
                }}
              />
            </div>
            <p>
              {mode === 'syllables'
                ? '复听滑音多敲、同键漏击和换字。需有逐音表情。'
                : mode === 'boundary'
                  ? '对照人声，逐处试听松键和落键。'
                  : mode === 'layers'
                    ? '对齐相似乐句，复听主旋律是否被和声盖住。'
                    : '逐音对照人声和琴键，固定原谱的时间和力度。'}
              选中的调整另存为副本。
            </p>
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
              <p>人声 WAV 请与谱面从同一时刻开始，保留曲首空白。仅在本机分析，不保存人声文件。</p>
              <Flex gap={8} align="center" wrap>
                <LocalUpload accept=".wav" disabled={pending} onFiles={(files) => reset(files[0])}>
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
            {error && <Alert showIcon type="error" title={error} />}
            {empty && (
              <Alert
                showIcon
                type="info"
                title={
                  mode === 'syllables'
                    ? '未找到有足够依据的拆合位置，原谱保持不变。'
                    : mode === 'layers'
                      ? '没有找到可对照的异音或声部建议，原谱保持不变。'
                      : '未发现可调整的音符交界，原谱保持不变。'
                }
              />
            )}
            <Flex justify="end" gap={8}>
              {pending && <Button onClick={() => request.current?.abort()}>取消复核</Button>}
              <Button
                loading={pending}
                aria-label="开始复核"
                type="primary"
                onClick={() => void start()}
                disabled={!source || (!file && !canRecover(source))}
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
