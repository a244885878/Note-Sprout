import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Flex, Segmented, Switch } from 'antd'
import {
  CaretRightOutlined,
  PauseOutlined,
  ReloadOutlined,
  RetweetOutlined,
} from '@ant-design/icons'
import { studio } from '../audio'
import type { Clip } from './render'
import { versionsFor, experiments, withSamples, type Playing } from './subjects'
import { rate } from './levels'
import { createAudition } from './player'
import { Ratings } from './Journal'
import { stamp } from './plan'
import { hasPiano, validMarks, type Ballot, type Marks } from './results'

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

type Trial = { current: Playing; busy: boolean; changed: boolean; change: (name: Playing) => void }

export function Listening({
  clip,
  volume,
  open,
  trial,
  record,
}: {
  clip: Clip
  volume: number
  open: boolean
  trial: Trial
  record: (ballot: Ballot) => void
}) {
  const [reversed, setReversed] = useState(() => Math.random() < 0.5)
  const [choice, setChoice] = useState(0)
  const [ensemble, setEnsemble] = useState(false)
  const [heard, setHeard] = useState(0)
  const [scores, setScores] = useState<{ solo: Marks; band: Marks }>({ solo: {}, band: {} })
  const mode = ensemble ? 'band' : 'solo'
  const marks = scores[mode]
  const pair = (heard >> (ensemble ? 2 : 0)) & 3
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
    const track = choice === Number(reversed) ? clip.reference : clip.candidate
    // 排除切换时的交叉淡入和空白。独奏与合奏分开计数。
    let from = (control.current?.position() ?? 0) + 0.02
    let marked = false
    const tick = () => {
      const now = Math.min(clip.duration, control.current?.position() ?? 0)
      setCursor(now)
      if (now + 0.03 < from) from = now + 0.02
      if (!marked && now - from >= 0.05) {
        if (hasPiano(track, from, now)) {
          marked = true
          setHeard((previous) => previous | (1 << (choice + (ensemble ? 2 : 0))))
        }
        from = now
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, clip, choice, ensemble, reversed])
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
    setScores({ solo: {}, band: {} })
    setVote(undefined)
    setCursor(0)
  }
  const versions = versionsFor(clip.piano)
  const live = clip.piano === 'recorded' ? 'layers' : clip.piano
  const labels = reversed ? [...versions].reverse() : versions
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
              {pair === 3
                ? '两版都已播放，选好后揭晓。'
                : pair
                  ? '请再听版本 ' + (pair === 1 ? 'B' : 'A') + ' 的琴声。'
                  : clip.band
                    ? '播放时可切换 A、B。请在相同伴奏设置下听过两版再选。'
                    : '播放时可切换 A、B。两版都听过后再选。'}
            </span>
            <Ratings marks={marks} change={(next) => setScores({ ...scores, [mode]: next })} />
            <Flex gap={8} wrap>
              {['更喜欢 A', '更喜欢 B', '听不出区别'].map((label, i) => (
                <Button
                  key={label}
                  disabled={pair !== 3 || !volume || !validMarks(marks)}
                  onClick={() => {
                    record({ pick: i, reversed, ensemble, marks })
                    setVote(i)
                  }}
                >
                  {label}
                </Button>
              ))}
            </Flex>
          </>
        ) : (
          <>
            <strong>{vote === 2 ? '这次听不出区别' : '这次更喜欢' + labels[vote]}</strong>
            <span>
              版本 A 是{labels[0]}，版本 B 是{labels[1]}。{versions[1]}已调整{' '}
              {clip.values.trimDb.toFixed(1)} dB。
            </span>
            <Flex gap={8} wrap>
              {live !== 'original' &&
                studio()?.native &&
                (trial.current !== live || (withSamples(live) && trial.changed)) && (
                  <Button type="primary" loading={trial.busy} onClick={() => trial.change(live)}>
                    在演奏室试用{experiments[live]}
                  </Button>
                )}
              <Button icon={<RetweetOutlined aria-hidden />} onClick={again}>
                重新打乱
              </Button>
            </Flex>
          </>
        )}
      </div>
    </>
  )
}
