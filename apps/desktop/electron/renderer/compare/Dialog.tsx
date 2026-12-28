import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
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
import {
  experiments,
  withSamples,
  descriptions,
  versionsFor,
  type Playing,
  type Subject,
} from './subjects'
import { defaultKey, keyName, repeatOptions, trialKeys, type Bank } from '../samples/bank'
import { ImportSamples } from '../samples/Import'
import { install } from '../samples/trial'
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

type Trial = { current: Playing; busy: boolean; changed: boolean; change: (name: Playing) => void }
let session: Playing = 'original'

function Listening({
  clip,
  volume,
  open,
  trial,
}: {
  clip: Clip
  volume: number
  open: boolean
  trial: Trial
}) {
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
              版本 A 是{labels[0]}，版本 B 是{labels[1]}。{versions[1]}已调整{' '}
              {clip.values.trimDb.toFixed(1)} dB。结果仅本次可见。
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

export default function Dialog({ current, close }: { current: Song; close: () => void }) {
  const { entries } = useCollection()
  const { volume } = useContext(PreviewSettings)
  // 懒加载的首次渲染可能被 React 放弃。挂载后再打开，避免未提交的
  // Portal 在键盘弹窗栈中占位，导致返回曲库后 Esc 无响应。
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => setOpen(true), [])
  const [song, setSong] = useState(current)
  const { limit, duration } = scoreRange(song)
  const [start, setStart] = useState(() => scoreRange(current).initial)
  const [clip, setClip] = useState<Clip>()
  const [issue, setIssue] = useState('')
  const [revision, retry] = useState(0)
  const [pending, setPending] = useState(true)
  const [piano, setPiano] = useState<Subject>('original')
  const [notes, setNotes] = useState<Bank>()
  const [releases, setReleases] = useState<Bank>()
  const local = withSamples(piano)
  const rotate = piano === 'rotate'
  const keyUp = piano === 'keyUp'
  const bank = keyUp ? releases : notes
  const keys = bank && local ? trialKeys(bank, rotate, keyUp) : []
  const ready = !local || keys.length > 0
  const testLabel = keyUp ? '松键试音' : rotate ? '同键连击' : local ? '力度试键' : '长按试键'
  const [key, setKey] = useState<number>()
  const [touch, setTouch] = useState<number>()
  const options = rotate && bank && key !== undefined ? repeatOptions(bank, key) : []
  const repeat = options.find((item) => item.value === touch)?.value ?? options[0]?.value
  const [currentPiano, setCurrentPiano] = useState<Playing>(session)
  const installed = useRef<Bank | undefined>(undefined)
  const transfer = useRef<AbortController | undefined>(undefined)
  useEffect(
    () => () => {
      transfer.current?.abort()
    },
    [open, bank],
  )
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function change(name: Playing) {
    const api = studio()
    if (!api || busy) return
    const task = new AbortController()
    transfer.current = task
    setBusy(true)
    setFailed(false)
    try {
      const ok = withSamples(name)
        ? bank && (await install(api, bank, task.signal, name))
        : await api.setPiano(name)
      if (!ok) throw new Error()
      installed.current = withSamples(name) ? bank : undefined
      session = name
      setCurrentPiano(name)
    } catch {
      if (!task.signal.aborted) setFailed(true)
    } finally {
      transfer.current = undefined
      setBusy(false)
    }
  }
  useEffect(() => {
    if (!open || !ready) return
    const request = new AbortController()
    const launch = setTimeout(() => {
      void prepareClip(song, start, request.signal, piano, key, bank, repeat)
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
  }, [song, start, open, revision, piano, key, bank, ready, repeat])
  function update(next: Song, time: number, setting = piano, held: number | null = key ?? null) {
    if (next === song && time === start && setting === piano && held === (key ?? null) && !issue)
      return
    setClip(undefined)
    setIssue('')
    setPending(true)
    setSong(next)
    setStart(time)
    if (setting !== piano || key !== held) setTouch(undefined)
    setPiano(setting)
    setKey(held ?? undefined)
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
        <Flex gap={12} align="center" justify="space-between" wrap>
          <label>
            对照项目
            <Select
              aria-label="对照项目"
              virtual={false}
              className="comparison-subject"
              value={piano}
              options={Object.entries(experiments).map(([value, label]) => ({ value, label }))}
              onChange={(value: Subject) => {
                const keepScore = withSamples(value) && local && key === undefined
                const selected =
                  value === 'keyUp' ? releases : withSamples(value) ? notes : undefined
                const held =
                  value === 'original' || keepScore
                    ? null
                    : defaultKey(selected, value === 'rotate', value === 'keyUp')
                update(song, start, value, held)
              }}
            />
          </label>
          {piano === 'original' ? (
            <p>两版等响度，顺序随机。</p>
          ) : (
            ready && (
              <Segmented
                aria-label="试听内容"
                options={[testLabel, '曲谱片段']}
                value={key === undefined ? '曲谱片段' : testLabel}
                onChange={(v) =>
                  update(
                    song,
                    start,
                    piano,
                    v === testLabel ? defaultKey(local ? bank : undefined, rotate, keyUp) : null,
                  )
                }
              />
            )
          )}
        </Flex>
        {local && (
          <ImportSamples
            key={keyUp ? 'up' : 'down'}
            open={open}
            keyUp={keyUp}
            rotate={rotate}
            bank={bank}
            disabled={busy}
            onChange={(next) => {
              if (!next && installed.current === bank && withSamples(currentPiano))
                void change('original')
              if (installed.current === bank) installed.current = undefined
              setClip(undefined)
              setIssue('')
              setPending(true)
              if (keyUp) setReleases(next)
              else setNotes(next)
              setTouch(undefined)
              setKey(defaultKey(next, rotate, keyUp))
            }}
          />
        )}
        {local && bank && !ready && (
          <Alert
            type="info"
            showIcon
            title={
              rotate
                ? '这套录音没有同档多次实录。请选择同一琴键同一力度的 r1、r2 等录音。'
                : '这套录音没有多档力度。请选择不同力度的录音，或切到「同键轮换」。'
            }
          />
        )}
        {ready &&
          (key !== undefined ? (
            <Flex gap={12} align="center" wrap>
              <label>
                音高
                <Select
                  aria-label="试键音高"
                  virtual={false}
                  className="comparison-subject"
                  value={key}
                  options={
                    local && bank
                      ? keys.map((value) => ({ label: keyName(value), value }))
                      : [
                          { label: '低音 A2', value: 45 },
                          { label: '中音 A3', value: 57 },
                          { label: '中音 A4', value: 69 },
                          { label: '高音 A5', value: 81 },
                        ]
                  }
                  onChange={(value) => update(song, start, piano, value)}
                />
              </label>
              {rotate ? (
                <label>
                  力度
                  <Select
                    className="comparison-subject"
                    aria-label="连击力度"
                    value={repeat}
                    options={options}
                    onChange={(v) => {
                      setClip(undefined)
                      setIssue('')
                      setPending(true)
                      setTouch(v)
                    }}
                  />
                </label>
              ) : (
                <p>
                  {keyUp
                    ? '依次短按、轻停和长按，留意松开时的余响。'
                    : local
                      ? '同一琴键由轻到重，连续弹奏六次。'
                      : '同一琴键长按 5 秒，留意后半段的变化。'}
                </p>
              )}
            </Flex>
          ) : (
            <>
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
            </>
          ))}
        {ready && local && (
          <p>
            {descriptions[piano]}
            {rotate && key !== undefined && '同一琴键连击八次。'}
            {clip?.coverage &&
              key === undefined &&
              '实录覆盖 ' +
                clip.coverage.covered +
                ' / ' +
                clip.coverage.total +
                ' 音（含预滚）。' +
                (rotate
                  ? '其中 ' + clip.coverage.alternated + ' 音切换了录音。'
                  : '其余沿用内置钢琴。')}
          </p>
        )}
        {pending && ready && (
          <div className="comparison-loading" role="status">
            正在准备 {key === undefined ? duration : 6} 秒对照…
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
        {clip && (
          <Listening
            clip={clip}
            volume={volume}
            open={open}
            trial={{ current: currentPiano, busy, change, changed: installed.current !== bank }}
          />
        )}
        {failed && <Alert type="error" title="未能切换钢琴，请稍后重试。" />}
        {busy && (
          <Alert
            type="info"
            title="正在切换钢琴，已按下的琴键会正常收尾。"
            action={
              <Button size="small" onClick={() => transfer.current?.abort()}>
                取消切换
              </Button>
            }
          />
        )}
        {currentPiano !== 'original' && (
          <Alert
            type="info"
            title={'演奏室正在试用「' + experiments[currentPiano] + '」，重启后恢复原声。'}
            action={
              <Button size="small" loading={busy} onClick={() => change('original')}>
                恢复原声
              </Button>
            }
          />
        )}
      </div>
    </Modal>
  )
}
