import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Alert, Button, Flex, Modal, Select, Slider } from 'antd'
import { ArrowDownOutlined, ArrowUpOutlined, StopOutlined } from '@ant-design/icons'
import { pianoKeys } from '@notesprout/music-theory'
import type { Harmony } from '../../../src/library/score/arrangement'
import { createNative, studio } from '../playback/audio'
import { performanceVolume } from '../../../src/piano/sound/volume'
import {
  actions,
  common,
  frets,
  keys,
  strings,
  voices,
  written,
  type Grip,
  type Stroke,
} from './strings'
import './Dialog.scss'

type Props = {
  stopRecording?: React.ReactNode
  harmony?: Harmony[]
  volume: number
  recorded: boolean
  close: () => void
}
const codeKeys = Array.from(keys, (k) => 'Key' + k)

export default function Guitar({ harmony, volume, recorded, close, stopRecording }: Props) {
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => setOpen(true), [])
  const choices = useMemo(() => written(harmony), [harmony])
  const [chord, setChord] = useState<Grip>('C')
  const [spread, setSpread] = useState(20)
  const [active, setActive] = useState<number[]>([])
  const [failed, setFailed] = useState(false)
  const pitches = voices(frets[chord])
  const board = useRef<ReturnType<typeof strings> | undefined>(undefined)
  const pointers = useRef(new Map<number, number>())
  const selectOpen = useRef(false)
  const timers = useRef(new Map<number, number>())
  const silence = useCallback(() => {
    timers.current.forEach((t) => window.clearTimeout(t))
    timers.current.clear()
    pointers.current.clear()
    board.current?.mute()
    setActive([])
  }, [])
  useEffect(() => {
    const api = studio()
    if (!open || !api?.native) return
    const audio = createNative(api, 'acoustic')
    audio.volume.value = volume
    board.current = strings(audio)
    const off = api.onInterrupt((error) => {
      silence()
      setFailed(error)
    })
    const hide = () => {
      if (document.hidden) silence()
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('blur', silence)
    return () => {
      off()
      silence()
      board.current = undefined
      audio.volume.value = performanceVolume(volume * 100, recorded) / 100
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('blur', silence)
    }
  }, [open, silence, volume, recorded])
  const playable = !!studio()?.native && !failed
  const pluck = useCallback(
    (action: Stroke) => {
      if (!playable || !board.current || !volume) return
      const notes = board.current.play(frets[chord], action, spread)
      if (!notes.length) return
      for (const { index, delay, midi } of notes) {
        window.clearTimeout(timers.current.get(index))
        function flash(value: number) {
          setActive((old) => {
            const next = [...old]
            next[index] = value
            return next
          })
        }
        const begin = () => {
          flash(midi)
          timers.current.set(
            index,
            window.setTimeout(() => {
              flash(0)
              timers.current.delete(index)
            }, 265),
          )
        }
        if (delay) timers.current.set(index, window.setTimeout(begin, delay * 1000))
        else begin()
      }
    },
    [chord, spread, volume, playable],
  )
  useEffect(() => {
    if (!open) return
    function key(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.isComposing || e.defaultPrevented)
        return
      if (
        e.target instanceof HTMLElement &&
        e.target.closest(
          'input:not([aria-expanded=false]),textarea,select,[role=listbox],[contenteditable=true]',
        )
      )
        return
      // 已收起的下拉层在退出动画中仍占据弹窗栈，允许立即退出吉他面板。
      if (e.key === 'Escape' && !selectOpen.current) {
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
        return
      }
      const select = common[codeKeys.indexOf(e.code)]
      const action = actions[e.code as keyof typeof actions]
      if (select) setChord(select)
      else if (action === 'mute') silence()
      else if (action) pluck(action)
      else if (/^Digit[1-6]$/.test(e.code)) pluck(Number(e.code.at(-1)) - 1)
      else return
      // 收起的下拉框仍持有焦点，先处理演奏键，避免它再次打开。展开时保留原生选项导航。
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [open, pluck, silence])
  function move(id: number, y: number, target: HTMLElement) {
    const rect = target.getBoundingClientRect()
    const at = Math.max(0, Math.min(5, Math.floor(((y - rect.top) * 6) / rect.height)))
    const prev = pointers.current.get(id)
    if (prev === at) return
    pointers.current.set(id, at)
    if (prev === undefined) pluck(at)
    else {
      const step = prev < at ? 1 : -1
      for (let i = prev + step; i !== at + step; i += step) pluck(i)
    }
  }
  const select = Object.keys(frets) as Grip[]
  const options = (rows: Grip[]) => rows.map((value) => ({ value, label: value }))
  return (
    <Modal
      title={<div className="collection-heading">木吉他</div>}
      className="music-dialog guitar"
      open={open}
      centered
      afterClose={close}
      onCancel={() => setOpen(false)}
      width="min(41rem,94vw)"
      footer={null}
    >
      <div className="guitar-body">
        <Flex align="center" justify="space-between" wrap gap={10}>
          <Flex align="center" gap={10}>
            {stopRecording}
            <strong>和弦</strong>
            <Select<Grip>
              aria-label="吉他和弦"
              value={chord}
              virtual={false}
              onOpenChange={(v) => {
                selectOpen.current = v
              }}
              onChange={(value: Grip) => setChord(value)}
              options={
                choices.length
                  ? [
                      { label: '本曲原调', options: options(choices) },
                      {
                        label: '更多和弦',
                        options: options(select.filter((k) => !choices.some((c) => c === k))),
                      },
                    ]
                  : options(select)
              }
            />
          </Flex>
          <span className="guitar-guide">选和弦后扫弦，或在弦上滑动</span>
        </Flex>
        <div className="guitar-grips" role="group" aria-label="常用和弦">
          {common.map((v, i) => (
            <Button
              key={v}
              aria-label={'和弦 ' + v}
              aria-pressed={chord === v}
              type={chord === v ? 'primary' : 'default'}
              onClick={() => setChord(v)}
            >
              <strong>{v}</strong>
              <kbd>{keys[i]}</kbd>
            </Button>
          ))}
        </div>
        <div
          aria-label="六根琴弦"
          role="group"
          className="guitar-board"
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.currentTarget.setPointerCapture(e.pointerId)
            move(e.pointerId, e.clientY, e.currentTarget)
          }}
          onPointerMove={(e) => {
            if (pointers.current.has(e.pointerId)) move(e.pointerId, e.clientY, e.currentTarget)
          }}
          onPointerUp={(e) => pointers.current.delete(e.pointerId)}
          onLostPointerCapture={(e) => pointers.current.delete(e.pointerId)}
          onPointerCancel={(e) => pointers.current.delete(e.pointerId)}
        >
          {pitches.map((midi, i) => {
            const fret = frets[chord][i]
            const n = 6 - i
            const current = active[i]
            const note = midi === null ? '制音' : pianoKeys[midi - 21]?.note
            return (
              <Button
                key={i}
                type="text"
                className="guitar-string"
                aria-label={n + '弦 ' + note}
                disabled={!playable || midi === null || !volume}
                data-sounding={current === midi}
                onClick={(e) => {
                  if (!e.detail) pluck(i)
                }}
              >
                <kbd>{i + 1}</kbd>
                <span>{n} 弦</span>
                <strong>{midi === null ? '×' : fret === 0 ? '空弦' : fret + ' 品'}</strong>
                <i style={{ height: 2.9 - 0.34 * i + 'px' }} />
                <span>{note}</span>
              </Button>
            )
          })}
        </div>
        <Flex gap={10} className="guitar-actions">
          <Button
            icon={<ArrowUpOutlined aria-hidden />}
            aria-label="上扫"
            disabled={!playable || !volume}
            onClick={() => pluck('up')}
          >
            上扫 <kbd>I</kbd>
          </Button>
          <Button
            type="primary"
            icon={<ArrowDownOutlined aria-hidden />}
            aria-label="下扫"
            disabled={!playable || !volume}
            onClick={() => pluck('down')}
          >
            下扫 <kbd>K</kbd>
          </Button>
          <Button icon={<StopOutlined aria-hidden />} aria-label="切音" onClick={silence}>
            切音 <kbd>L</kbd>
          </Button>
        </Flex>
        <div className="guitar-spacing">
          <label>扫弦间隔</label>
          <Slider
            min={5}
            max={45}
            value={spread}
            onChange={setSpread}
            ariaLabelForHandle="扫弦间隔"
            tooltip={{ open: false }}
          />
          <span>{spread} 毫秒</span>
        </div>
        {!playable ? (
          <Alert showIcon type="warning" title="原生输出不可用，请检查设备后重新打开。" />
        ) : !volume ? (
          <Alert type="info" showIcon title="演奏室已静音。" />
        ) : (
          <p>数字 1 到 6 从粗弦拨到细弦。× 表示不发声。关闭后恢复演奏键盘。</p>
        )}
      </div>
    </Modal>
  )
}
