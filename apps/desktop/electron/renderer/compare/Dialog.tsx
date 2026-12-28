import { useContext, useEffect, useRef, useState } from 'react'
import { Alert, Button, Flex, InputNumber, Modal, Segmented, Select, Slider, Switch } from 'antd'
import {
  CaretRightOutlined,
  PauseOutlined,
  ReloadOutlined,
  RetweetOutlined,
  SwapOutlined,
} from '@ant-design/icons'
import type { Song } from '../../../src/library/catalog'
import { PreviewSettings, useCollection } from '../../../src/collection/context'
import { studio } from '../audio'
import { prepareClip, scoreRange, type Clip } from './render'
import { ClipError, rate } from './levels'
import { createAudition } from './player'
import './compare.css'

function stamp(seconds: number) {
  const s = Math.max(0, Math.floor(seconds))
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
}

function Strip({ clip, cursor }: { clip: Clip; cursor: number }) {
  const scale = 600 / clip.duration
  const notes = clip.events.filter((n) => n.at + n.duration > clip.skip / rate)
  const lo = Math.min(...notes.map((n) => n.midi)),
    hi = Math.max(...notes.map((n) => n.midi))
  const mid = (lo + hi) / 2
  return (
    <div className="comparison-strip">
      <svg
        viewBox="0 0 600 100"
        preserveAspectRatio="none"
        aria-label="所选片段的钢琴音符与播放位置"
        role="img"
      >
        {Array.from({ length: clip.duration - 1 }, (_, i) => (
          <path
            key={i}
            d={'M' + (i + 1) * scale + ' 0v100'}
            stroke="currentColor"
            opacity={i % 3 === 2 ? 0.16 : 0.06}
          />
        ))}
        {notes.map((n, i) => {
          const x = (n.at - clip.skip / rate) * scale
          return (
            <rect
              key={i}
              x={x}
              y={47 - (n.midi - mid) * Math.min(7, 70 / Math.max(1, hi - lo))}
              width={Math.max(1.5, n.duration * scale - 1.2)}
              height="6"
              rx="2"
              fill="currentColor"
              opacity={0.45 + n.velocity / 235}
            />
          )
        })}
        <path
          className="comparison-cursor"
          d={'M' + cursor * scale + ' 0v100'}
          stroke="currentColor"
          strokeWidth={2}
        />
      </svg>
      <div>
        <span>{stamp(clip.start)}</span>
        <span>已播放 {cursor.toFixed(1)} 秒</span>
        <span>{stamp(clip.start + clip.duration)}</span>
      </div>
    </div>
  )
}

function Listening({ clip, volume, open }: { clip: Clip; volume: number; open: boolean }) {
  const [reversed, setReversed] = useState(() => Math.random() < 0.5)
  const [choice, setChoice] = useState(0)
  const [ensemble, setEnsemble] = useState(false)
  const [heard, setHeard] = useState(0)
  const [vote, setVote] = useState<number>()
  const [playing, setPlaying] = useState(false)
  const [cursor, setCursor] = useState(0)
  const [error, setError] = useState(false)
  const control = useRef<ReturnType<typeof createAudition> | undefined>(undefined)
  function pause() {
    setPlaying(false)
    setCursor(control.current?.pause() ?? 0)
  }
  useEffect(() => {
    if (!open) return
    const unsubscribe = studio()?.onInterrupt(pause)
    window.addEventListener('blur', pause)
    return () => {
      unsubscribe?.()
      window.removeEventListener('blur', pause)
      control.current?.close()
      control.current = undefined
    }
  }, [open])
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const tick = () => {
      setCursor(Math.min(clip.duration, control.current?.position() ?? 0))
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, clip.duration])
  async function play() {
    setError(false)
    try {
      const player = (control.current ??= createAudition(clip, reversed, volume, () => {
        setPlaying(false)
        setCursor(0)
      }))
      await player.play(choice, ensemble)
      if (control.current !== player) return
      setPlaying(true)
      setHeard((prev) => prev | (1 << choice))
    } catch {
      setError(true)
    }
  }
  function again() {
    pause()
    control.current?.close()
    control.current = undefined
    setChoice(0)
    setReversed(Math.random() < 0.5)
    setHeard(0)
    setVote(undefined)
    setCursor(0)
  }
  const labels = reversed ? ['桌面原生', '网页版'] : ['网页版', '桌面原生']
  return (
    <>
      <Strip clip={clip} cursor={cursor} />
      <Flex justify="space-between" align="center" wrap gap={12}>
        <Flex gap={8}>
          <Button
            type="primary"
            aria-label={playing ? '暂停对照' : '播放对照'}
            icon={playing ? <PauseOutlined /> : <CaretRightOutlined />}
            onClick={playing ? pause : play}
          >
            {playing ? '暂停' : cursor ? '继续' : '播放'}
          </Button>
          <Button
            aria-label="从头试听"
            icon={<ReloadOutlined />}
            onClick={() => {
              control.current?.rewind()
              setCursor(0)
              void play()
            }}
          >
            重播
          </Button>
        </Flex>
        <Segmented
          aria-label="选择试听版本"
          options={[
            { label: '版本 A', value: 0 },
            { label: '版本 B', value: 1 },
          ]}
          value={choice}
          onChange={(value) => {
            setChoice(value)
            control.current?.mix(value, ensemble)
            if (playing) setHeard((prev) => prev | (1 << value))
          }}
        />
        {clip.band ? (
          <label className="comparison-band">
            加入伴奏
            <Switch
              aria-label="加入伴奏"
              checked={ensemble}
              onChange={(value) => {
                setEnsemble(value)
                control.current?.mix(choice, value)
              }}
            />
          </label>
        ) : (
          <span className="comparison-solo">钢琴独奏</span>
        )}
      </Flex>
      {error && <Alert type="error" showIcon title="暂时无法试听，请检查音频设备后重试。" />}
      {!volume && <Alert type="info" title="演奏室已静音。请先恢复音量再试听。" />}
      <div className="comparison-verdict">
        {vote === undefined ? (
          <>
            <strong>哪一版更自然？</strong>
            <span>
              {heard === 3 ? '选好后揭晓版本。' : '播放时可随时切换 A、B。两版都听过后再选。'}
            </span>
            <Flex gap={8} wrap>
              {['更喜欢 A', '更喜欢 B', '听不出区别'].map((label, i) => (
                <Button key={label} disabled={heard !== 3 || !volume} onClick={() => setVote(i)}>
                  {label}
                </Button>
              ))}
            </Flex>
          </>
        ) : (
          <>
            <strong>{vote === 2 ? '这次听不出区别' : '这次更喜欢' + labels[vote]}</strong>
            <span>
              版本 A 是{labels[0]}，版本 B 是{labels[1]}。原生钢琴已调整{' '}
              {clip.values.trimDb.toFixed(1)} dB。结果仅本次可见。
            </span>
            <Button icon={<RetweetOutlined aria-hidden />} onClick={again}>
              重新打乱
            </Button>
          </>
        )}
      </div>
    </>
  )
}

export default function Dialog({ current, close }: { current: Song; close: () => void }) {
  const { entries } = useCollection()
  const { volume } = useContext(PreviewSettings)
  const [open, setOpen] = useState(true)
  const [song, setSong] = useState(current)
  const { limit, duration } = scoreRange(song)
  const [start, setStart] = useState(() => scoreRange(current).initial)
  const [clip, setClip] = useState<Clip>()
  const [issue, setIssue] = useState('')
  const [revision, retry] = useState(0)
  const [pending, setPending] = useState(true)
  useEffect(() => {
    if (!open) return
    const request = new AbortController()
    const launch = setTimeout(() => {
      void prepareClip(song, start, request.signal)
        .then((next) => {
          if (!request.signal.aborted) {
            setClip(next)
            setPending(false)
          }
        })
        .catch((e) => {
          if (!request.signal.aborted) {
            setIssue(e instanceof ClipError ? e.message : '对照准备失败，请重试或换一首曲子。')
            setPending(false)
          }
        })
    }, 180)
    return () => {
      clearTimeout(launch)
      request.abort()
    }
  }, [song, start, open, revision])
  function update(next: Song, time: number) {
    if (next === song && time === start && !issue) return
    setClip(undefined)
    setIssue('')
    setPending(true)
    setSong(next)
    setStart(time)
    retry((n) => n + 1)
  }
  return (
    <Modal
      className="music-dialog comparison"
      centered
      open={open}
      afterClose={close}
      onCancel={() => setOpen(false)}
      footer={null}
      width="min(42rem, 94vw)"
      title={
        <div className="collection-heading">
          <SwapOutlined aria-hidden />
          钢琴对照
        </div>
      }
    >
      <div className="comparison-body">
        <p>同一份主旋律，按原调、原速匹配琴声响度。每轮随机排列两版。</p>
        <Flex gap={12} align="center" wrap>
          <Select
            showSearch={{ optionFilterProp: 'label' }}
            aria-label="对照曲目"
            className="comparison-song"
            value={entries.find((e) => e.song === song)?.id ?? song.title}
            options={entries.map((e) => ({ value: e.id, label: e.song.title }))}
            onChange={(key) => {
              const next = entries.find((e) => e.id === key)?.song
              if (next) update(next, scoreRange(next).initial)
            }}
          />
          <label>
            起点{' '}
            <InputNumber
              aria-label="起点秒数"
              suffix="秒"
              disabled={!limit}
              min={0}
              max={limit}
              precision={0}
              value={start}
              onChange={(n) => {
                if (n !== null) update(song, Math.max(0, Math.min(limit, Math.round(n))))
              }}
            />
          </label>
        </Flex>
        {limit > 0 && (
          <div className="comparison-range">
            <span>{stamp(0)}</span>
            <Slider
              min={0}
              max={Math.max(1, limit)}
              disabled={!limit}
              value={start}
              ariaLabelForHandle="片段起点"
              tooltip={{ formatter: (n) => stamp(n ?? 0) }}
              onChange={(value) => update(song, value)}
            />
            <span>{stamp(limit)}</span>
          </div>
        )}
        {pending && (
          <div className="comparison-loading" role="status">
            正在准备 {duration} 秒对照…
          </div>
        )}
        {issue && (
          <Alert
            type="warning"
            showIcon
            title={issue}
            action={
              <Button size="small" onClick={() => update(song, start)}>
                重试
              </Button>
            }
          />
        )}
        {clip && <Listening clip={clip} volume={volume} open={open} />}
      </div>
    </Modal>
  )
}
