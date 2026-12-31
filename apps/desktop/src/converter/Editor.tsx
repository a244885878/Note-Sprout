import { useImperativeHandle, type Ref, useEffect, useRef, useState } from 'react'
import { Button, Form, Input, InputNumber, Select, Tooltip } from 'antd'
import { CaretRightFilled, PauseOutlined } from '@ant-design/icons'
import { changeTone, play, stop, setBacking } from '../../../../tools/converter/src/preview'
import { canChoose, offline, local, download, save } from '../../../../tools/converter/src/save'
import {
  pack,
  revise,
  type Input as Source,
  type Draft,
} from '../../../../tools/converter/src/score'
import Measure from './Measure'
import TonePicker from '../piano/tones/TonePicker'
import type { Tone } from '../piano/tones/timbres'

function destination(backing?: Blob) {
  if (backing) return '加入曲库会保留分轨伴奏。导出的 JSON 仅含曲谱与歌词。'
  if (local) return '只把曲谱写入本机项目，原录音不随曲谱保存。'
  if (!offline) return '加入此浏览器的本机曲库，其他访客看不到。'
  if (canChoose) return '可选音芽项目根目录，或导出后在音芽中添加。'
  return '请先导出曲谱，在音芽「添加曲子」中选择导出的文件。'
}
interface Props {
  ref: Ref<() => void>
  input: Source
  recording?: File
  dirty: boolean
  setDirty: (value: boolean) => void
  saving: boolean
  setSaving: (value: boolean) => void
  loading: boolean
  discard: (action: string) => Promise<boolean>
}
export default function Editor({
  ref,
  input,
  recording,
  dirty,
  setDirty,
  saving,
  setSaving,
  loading,
  discard,
}: Props) {
  const { backing, alternatives = [] } = input
  const [draft, setDraft] = useState(input.draft)
  const [tone, setTone] = useState<Tone>('piano')
  const [track, setTrack] = useState(-1)
  const [index, setIndex] = useState(0)
  const [cursor, setCursor] = useState(0)
  const [live, setLive] = useState<number>()
  const [result, setResult] = useState('')
  const [error, setError] = useState(false)
  const original = useRef<HTMLAudioElement>(null)
  const generation = useRef(0)
  const message = useRef<HTMLParagraphElement>(null)
  const playing = live !== undefined
  function silence() {
    generation.current++
    original.current?.pause()
    stop()
    setLive(undefined)
  }
  useEffect(() => {
    const player = original.current
    const url = recording && URL.createObjectURL(recording)
    if (player && url) player.src = url
    setBacking(backing)
    window.addEventListener('pagehide', silence)
    return () => {
      window.removeEventListener('pagehide', silence)
      stop()
      player?.pause()
      if (url) URL.revokeObjectURL(url)
      setBacking()
    }
  }, [recording, backing])
  useImperativeHandle(ref, () => silence)
  useEffect(() => {
    if (result) message.current?.scrollIntoView({ block: 'nearest' })
  }, [result])

  function change(patch: Partial<Draft>) {
    silence()
    setDraft(revise(draft, patch, index))
    setDirty(true)
    setResult('')
  }
  function select(bar: number, offset: number) {
    silence()
    setIndex(bar)
    setCursor(offset)
  }
  function fail(reason: unknown) {
    setError(true)
    setResult(
      reason instanceof Error && !(reason instanceof DOMException)
        ? reason.message
        : '无法保存，请检查权限或先导出曲谱。',
    )
  }
  async function switchTrack(value: number) {
    if (dirty && !(await discard('更换声部'))) return
    try {
      const next = alternatives[value]?.read() ?? input.draft
      select(0, 0)
      setTrack(value)
      setDraft(next)
      setResult('')
      setDirty(false)
    } catch (reason) {
      fail(reason)
    }
  }
  function listen(single = false) {
    silence()
    if (playing && !single) return
    if (!Number.isInteger(draft.bpm) || draft.bpm < 40 || draft.bpm > 200)
      return fail(new Error('速度请填写 40 到 200 之间的整数。'))
    const token = generation.current
    setLive(-1)
    void play(
      draft,
      index * 8 + (single ? cursor : 0),
      (n) => {
        const bar = Math.floor(n / 8)
        setIndex(bar)
        if (bar !== index) setCursor(0)
        setLive(n % 8)
      },
      silence,
      single,
      tone,
    ).catch(() => {
      if (token !== generation.current) return
      silence()
      fail(new Error('无法试听，请检查浏览器的声音权限。'))
    })
  }
  async function submit(toLibrary: boolean) {
    if (saving || loading) return
    silence()
    setError(false)
    setSaving(true)
    try {
      const sheet = pack(draft)
      if (toLibrary) {
        setResult('正在保存…')
        setResult(await save(sheet, recording, backing))
      } else {
        download(sheet)
        setResult(
          backing
            ? '已导出曲谱。要保留分轨伴奏，请再点「加入音芽曲库」。'
            : '已请求下载，请在音芽「添加曲子」中选择保存的 .notes.json 文件。',
        )
      }
      if (toLibrary || !backing) setDirty(false)
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === 'AbortError') setResult('已取消保存。')
      else fail(reason)
    } finally {
      setSaving(false)
    }
  }
  return (
    <section id="editor" hidden={loading} inert={saving}>
      <Form layout="vertical" disabled={saving}>
        <div className="heading">
          <h2>校对练习谱</h2>
          <span id="summary">{draft.bars.length} 小节 · 4/4 拍</span>
          <div className="preview-actions">
            <TonePicker
              tone={tone}
              onChange={(value) => {
                setTone(value)
                changeTone(value)
              }}
            />
            <Button
              type="primary"
              id="play"
              icon={playing ? <PauseOutlined /> : <CaretRightFilled />}
              onClick={() => listen()}
            >
              {playing ? '停止试听' : '试听练习谱'}
            </Button>
          </div>
        </div>
        {recording && (
          <div className="recording">
            <span>原录音</span>
            <audio
              ref={original}
              controls
              id="original"
              aria-label="试听原录音"
              onPlay={() => {
                generation.current++
                stop()
                setLive(undefined)
              }}
            />
          </div>
        )}
        <p className="sub">
          点选一格调整音高和力度，横线表示延续前音。试听从本小节开始。
          {backing
            ? '休表示不用按键。试听包含分离的伴奏，旋律与和弦为估算。'
            : recording
              ? '节拍和和弦为估算。'
              : ''}
        </p>
        <div className="controls">
          <Form.Item label="曲名" htmlFor="title">
            <Input
              id="title"
              value={draft.title}
              maxLength={30}
              onChange={(e) => change({ title: e.target.value })}
            />
          </Form.Item>
          <Form.Item label="作者" htmlFor="author">
            <Input
              id="author"
              value={draft.author}
              maxLength={50}
              placeholder="选填"
              onChange={(e) => change({ author: e.target.value })}
            />
          </Form.Item>
          <Form.Item label="速度（BPM）" htmlFor="tempo">
            <Tooltip title={backing ? '跟随原曲伴奏，速度可在音芽中调节。' : null}>
              <InputNumber
                id="tempo"
                value={draft.bpm || null}
                min={40}
                max={200}
                precision={0}
                readOnly={!!backing}
                onChange={(value) => change({ bpm: value ?? 0 })}
              />
            </Tooltip>
          </Form.Item>
          {alternatives.length > 1 && (
            <Form.Item label="旋律声部" htmlFor="track">
              <Select<number>
                id="track"
                value={track}
                onChange={switchTrack}
                options={[
                  { label: '自动选择', value: -1 },
                  ...alternatives.map((t, i) => ({ label: t.name, value: i })),
                ]}
              />
            </Form.Item>
          )}
        </div>
        <Measure
          bar={draft.bars[index]!}
          index={index}
          total={draft.bars.length}
          cursor={cursor}
          live={live}
          select={select}
          update={(measure) => {
            const bars = draft.bars.slice()
            bars[index] = measure
            change({ bars })
          }}
          listen={() => listen(true)}
        />
        <div className="save">
          <p id="destination" className="sub">
            {destination(backing)}
          </p>
          <Button id="export" onClick={() => submit(false)}>
            导出 .notes.json
          </Button>
          {(!offline || canChoose) && (
            <Button id="save" type="primary" loading={saving} onClick={() => submit(true)}>
              {!backing && (local || offline) ? '保存到项目' : '加入音芽曲库'}
            </Button>
          )}
        </div>
        <p ref={message} id="result" role="status" data-error={error}>
          {result}
        </p>
      </Form>
    </section>
  )
}
