import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Alert, Button, Flex, InputNumber, Modal, Select, Slider, Tooltip } from 'antd'
import {
  CaretRightOutlined,
  LeftOutlined,
  PauseOutlined,
  ReloadOutlined,
  RightOutlined,
  SlidersOutlined,
  SoundOutlined,
} from '@ant-design/icons'
import { studio } from '../playback/audio'
import {
  initial,
  lanes,
  laneOf,
  names,
  passage,
  sections,
  support,
  type Levels,
  type Lane,
  type Passage,
  type Source,
} from './arrangement/arrange'
import { clearMix, setMix, optionsFor } from './playback/live'
import { makePlayer, prepare, type Prepared } from './playback/player'
import './Dialog.scss'

type Props = Source & { volume: number; close: (apply: boolean) => void }

function Grid({
  part,
  harmony,
  cursor,
}: {
  part: Passage
  harmony: Source['harmony']
  cursor: number
}) {
  const bar = part.first / 8
  const slot = cursor / part.seconds
  return (
    <div className="singing-grid" aria-label="弹唱小节和强拍" role="group">
      {harmony.slice(bar, bar + 2).map((measure, i) => {
        const start = measure.beatOffset ?? 0
        const [a, b] = measure.chords
        return (
          <div key={i} className="singing-bar">
            <div>
              <span>第 {bar + i + 1} 小节</span>
              <span>{measure.section || (measure.chorus ? '副歌' : '演唱段')}</span>
            </div>
            <div className="singing-pulses">
              {Array.from({ length: 8 }, (_, k) => {
                const beat = k - start
                const now = slot >= i * 8 + k && slot < i * 8 + k + 1
                return (
                  <span
                    key={k}
                    className={beat % 2 === 0 ? 'on-beat' : ''}
                    data-active={now && cursor > 0}
                  >
                    <b>{beat === 0 ? a : beat === 4 && a !== b ? b : ''}</b>
                    <i />
                  </span>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function Mixer({
  available,
  part,
  harmony,
  open,
  levels,
  update,
  volume,
}: {
  available: ReadonlySet<Lane>
  part: Passage
  harmony: Source['harmony']
  open: boolean
  levels: Levels
  update: (l: Levels) => void
  volume: number
}) {
  const [solo, setSolo] = useState<Lane>()
  const [clip, setClip] = useState<Prepared>()
  const [issue, setIssue] = useState('')
  const [retry, setRetry] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [cursor, setCursor] = useState(0)
  const player = useRef<ReturnType<typeof makePlayer> | undefined>(undefined)
  function pause() {
    setCursor(player.current?.pause() ?? 0)
    setPlaying(false)
  }
  useEffect(() => {
    if (!open) return
    const api = studio()
    if (!api) return
    const cancel = new AbortController()
    const timer = setTimeout(() => {
      void prepare(api, part, cancel.signal)
        .then((next) => {
          if (!cancel.signal.aborted) setClip(next)
        })
        .catch((error) => {
          if (!cancel.signal.aborted)
            setIssue(
              error instanceof RangeError ? error.message : '无法准备声部，请重试或换一个起点。',
            )
        })
    }, 120)
    const unsubscribe = api.onInterrupt(pause)
    window.addEventListener('blur', pause)
    return () => {
      cancel.abort()
      clearTimeout(timer)
      unsubscribe()
      window.removeEventListener('blur', pause)
      player.current?.close()
      player.current = undefined
    }
  }, [part, open, retry])
  useEffect(() => player.current?.mix(levels, solo), [levels, solo])
  useEffect(() => {
    if (!playing) return
    let frame = 0
    function tick() {
      setCursor(player.current?.position() ?? 0)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing])
  async function play(restart = false) {
    if (!clip) return
    try {
      const current = (player.current ??= makePlayer(clip, volume, () => {
        setPlaying(false)
        setCursor(0)
      }))
      if (await current.start(levels, solo, restart)) setPlaying(true)
    } catch {
      if (player.current) pause()
      setIssue('音频输出中断，请检查设备后重试。')
    }
  }
  const silent = !solo && !lanes.some((k) => clip?.parts[k] && levels[k])
  const blocked = !clip || !volume || !!issue
  return (
    <>
      <Grid part={part} harmony={harmony} cursor={cursor} />
      <div className="singing-tracks">
        {lanes.map((lane) => {
          const label = names[lane]
          const present = available.has(lane)
          const absent = !!clip && !clip.parts[lane]
          const current = solo === lane
          return (
            <div key={lane} data-quiet={absent || (!!solo && !current)} data-solo={current}>
              <span>{label}</span>
              <Slider
                ariaLabelForHandle={label + '音量'}
                tooltip={{ open: false }}
                value={levels[lane]}
                disabled={!present || !!solo}
                onChange={(v) => update({ ...levels, [lane]: v })}
              />
              <Tooltip title={absent && present ? '当前片段无声，仍可调节全曲音量' : undefined}>
                <span>{present ? levels[lane] + '%' : '无声'}</span>
              </Tooltip>
              <Tooltip title={current ? '回到合奏' : '按原力度单独试听'}>
                <Button
                  size="small"
                  aria-label={'单听' + label}
                  aria-pressed={current}
                  icon={<SoundOutlined aria-hidden />}
                  type={current ? 'primary' : 'default'}
                  disabled={blocked || absent}
                  onClick={() => setSolo(current ? undefined : lane)}
                >
                  {current ? '合奏' : '单听'}
                </Button>
              </Tooltip>
            </div>
          )
        })}
      </div>
      {issue && (
        <Alert
          type="warning"
          title={issue}
          showIcon
          action={
            <Button
              size="small"
              onClick={() => {
                setIssue('')
                setClip(undefined)
                setSolo(undefined)
                setPlaying(false)
                setCursor(0)
                setRetry((n) => n + 1)
              }}
            >
              重试
            </Button>
          }
        />
      )}
      <Flex align="center" gap={10} wrap>
        <Button
          type="primary"
          aria-label={playing ? '暂停弹唱试听' : '播放弹唱试听'}
          loading={!clip && !issue}
          disabled={blocked || (!playing && silent)}
          onClick={() => (playing ? pause() : void play())}
          icon={playing ? <PauseOutlined /> : <CaretRightOutlined />}
        >
          {playing ? '暂停' : cursor ? '继续' : '播放'}
        </Button>
        <Button
          aria-label="重播弹唱试听"
          icon={<ReloadOutlined />}
          disabled={blocked || silent}
          onClick={() => void play(true)}
        >
          重播
        </Button>
        <span role="status">
          {!volume
            ? '演奏室已静音'
            : !clip
              ? issue
                ? '等待重试'
                : '正在准备声部…'
              : solo
                ? '单听' + names[solo]
                : silent
                  ? '各声部已静音'
                  : '合奏 · ' + Math.round(30 / part.seconds) + ' BPM'}
        </span>
        <Button
          type="text"
          style={{ marginInlineStart: 'auto' }}
          onClick={() => {
            update(initial)
            setSolo(undefined)
          }}
        >
          重置音量
        </Button>
      </Flex>
    </>
  )
}

export default function Dialog({ vocal, harmony, close, volume }: Props) {
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => setOpen(true), [])
  const current = optionsFor(vocal)
  const [levels, setLevels] = useState(() => current?.levels ?? initial)
  const apply = useRef(false)
  const native = !!studio()?.native
  const [bar, setBar] = useState(() => {
    // 前两小节全是休止时，试听从第一个有演奏的片段打开。整曲时钟不动。
    const first = vocal.measures.findIndex((row) => row.some((n) => !n.rest))
    return first < 2 ? 0 : first
  })
  const choices = useMemo(() => sections(harmony), [harmony])
  const track = useMemo(() => support({ vocal, harmony }), [vocal, harmony])
  const available = useMemo(() => {
    const found = new Set<Lane>(['hand'])
    for (const row of track) for (const hit of row) found.add(laneOf(hit))
    return found
  }, [track])
  const enabled = lanes.some((k) => k !== 'hand' && available.has(k) && levels[k] > 0)
  const part = useMemo(() => passage({ vocal, harmony }, track, bar), [vocal, harmony, track, bar])
  function install(on: boolean) {
    if (on && !enabled) return
    if (on) setMix(vocal, track, levels)
    else clearMix(vocal)
    apply.current = true
    setOpen(false)
  }
  const section = choices.filter((o) => o.value <= bar).at(-1)
  return (
    <Modal
      className="music-dialog singing"
      centered
      open={open}
      onCancel={() => setOpen(false)}
      afterClose={() => close(apply.current)}
      footer={null}
      width="min(38rem,94vw)"
      title={
        <div className="collection-heading">
          <SlidersOutlined aria-hidden />
          弹唱编配
        </div>
      }
    >
      <div className="singing-body">
        <Flex align="center" wrap gap={8}>
          <Select
            aria-label="弹唱段落"
            className="singing-section"
            virtual={false}
            value={section?.value}
            options={choices}
            onChange={setBar}
          />
          <Button
            icon={<LeftOutlined />}
            disabled={!bar}
            aria-label="往前两小节"
            onClick={() => setBar(Math.max(0, bar - 2))}
          />
          <InputNumber
            min={1}
            max={harmony.length}
            precision={0}
            aria-label="弹唱起始小节"
            value={bar + 1}
            onChange={(n) => {
              if (n && Number.isInteger(n) && n <= harmony.length && n >= 1) setBar(n - 1)
            }}
          />
          <Button
            icon={<RightOutlined />}
            disabled={bar + 2 >= harmony.length}
            aria-label="往后两小节"
            onClick={() => setBar(Math.min(harmony.length - 1, bar + 2))}
          />
        </Flex>
        <Mixer
          key={bar}
          available={available}
          part={part}
          harmony={harmony}
          open={open}
          levels={levels}
          update={setLevels}
          volume={volume}
        />
        <p>
          弹唱谱音量只用于试听。启用后切到弹唱谱，示范、跟练和演奏会按设置加入和弦、低音与节奏。手弹时不会代弹。
        </p>
        {native ? (
          <Flex align="center" wrap gap={8} justify="space-between">
            {current ? (
              <Button onClick={() => install(false)}>关闭辅助声部</Button>
            ) : (
              <span>只在本次打开的曲谱中生效</span>
            )}
            <Button type="primary" onClick={() => install(true)} disabled={!enabled}>
              {current ? '更新弹唱编配' : '在演奏室启用'}
            </Button>
          </Flex>
        ) : (
          <Alert type="info" title="原生音频不可用，暂时只能试听。" />
        )}
      </div>
    </Modal>
  )
}
