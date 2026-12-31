import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Button, Flex, InputNumber, Progress, Segmented } from 'antd'
import {
  CaretRightOutlined,
  PauseOutlined,
  ReloadOutlined,
  RetweetOutlined,
  UploadOutlined,
} from '@ant-design/icons'
import { PreviewSettings } from '../../../../src/collection/store/context'
import LocalUpload from '../../../../src/importer/files/LocalUpload'
import { usePair } from '../../compare/listening/usePair'
import { scoreRange, stamp } from '../../compare/listening/plan'
import { ClipError } from '../../compare/listening/levels'
import type { Source } from '../analysis/changes'
import { canRecover } from '../review/input'
import { readPair, stemClip, type Part, type Stems } from '../audio/stems'

const names = { voice: '人声', band: '伴奏' }
function Blind({ clip, open }: { clip: ReturnType<typeof stemClip>; open: boolean }) {
  const { volume } = useContext(PreviewSettings)
  const {
    reversed,
    choice,
    choose,
    playing,
    pair,
    vote,
    setVote,
    cursor,
    error,
    pause,
    play,
    rewind,
    again,
  } = usePair(clip, volume, open)
  const label = (n: number) => (n === Number(reversed) ? '基准轨' : '对照轨')
  return (
    <>
      <Flex vertical gap={10} className="vocal-input">
        <Flex justify="space-between" align="center" wrap gap={8}>
          <Segmented
            aria-label="分轨试听版本"
            options={[
              { label: '版本 A', value: 0 },
              { label: '版本 B', value: 1 },
            ]}
            value={choice}
            onChange={choose}
          />
          <Flex gap={8}>
            <Button
              type="primary"
              aria-label={playing ? '暂停分轨试听' : '播放分轨试听'}
              disabled={!volume}
              onClick={playing ? pause : play}
              icon={playing ? <PauseOutlined aria-hidden /> : <CaretRightOutlined aria-hidden />}
            >
              {playing ? '暂停' : cursor ? '继续' : '播放'}
            </Button>
            <Button icon={<ReloadOutlined aria-hidden />} disabled={!volume} onClick={rewind}>
              重播
            </Button>
          </Flex>
        </Flex>
        <Progress
          percent={(100 * cursor) / clip.duration}
          size="small"
          showInfo={false}
          aria-label="分轨试听进度"
        />
        <div className="vocal-conclusion">
          <span>{stamp(clip.start)}</span>
          <span>已播放 {cursor.toFixed(1)} 秒</span>
          <span>{stamp(clip.start + clip.duration)}</span>
        </div>
      </Flex>
      {error && <Alert type="error" showIcon title="暂时无法试听，请检查设备后重试。" />}
      {!volume && <p>演奏室已静音。</p>}
      {vote === undefined ? (
        <Flex vertical gap={8}>
          <strong>
            {pair === 3
              ? '更喜欢哪一版？'
              : pair
                ? '再听一遍版本 ' + (pair === 1 ? 'B' : 'A') + ' 即可选择。'
                : '播放时可随时切换，两版都听过后再选。'}
          </strong>
          <Flex gap={8} wrap>
            {['更喜欢 A', '更喜欢 B', '听不出区别'].map((v, i) => (
              <Button key={v} disabled={!volume || pair !== 3} onClick={() => setVote(i)}>
                {v}
              </Button>
            ))}
          </Flex>
        </Flex>
      ) : (
        <Flex vertical gap={8} align="start">
          <strong>{vote === 2 ? '这次听不出区别' : '这次更喜欢' + label(vote)}</strong>
          <p>
            版本 A 是{label(0)}，版本 B 是{label(1)}。对照轨已调整 {clip.values.trimDb.toFixed(1)}{' '}
            dB。
          </p>
          <Button icon={<RetweetOutlined aria-hidden />} onClick={again}>
            重新打乱
          </Button>
        </Flex>
      )}
    </>
  )
}

function Fragments({ pair, initial, open }: { pair: Stems; initial: number; open: boolean }) {
  const limit = Math.max(0, Math.floor(pair.seconds - 0.5))
  const [start, setStart] = useState(Math.min(initial, limit))
  const current = useMemo(() => {
    try {
      return stemClip(pair, start)
    } catch (e) {
      return e instanceof ClipError ? e.message : '未能准备所选片段，请换一个起点。'
    }
  }, [pair, start])
  return (
    <>
      <Flex gap={8} align="center" wrap>
        <label className="vocal-row">
          起点（秒）
          <InputNumber
            aria-label="分轨起点"
            min={0}
            max={limit}
            precision={0}
            value={start}
            onChange={(value) => {
              if (value !== null && value >= 0 && value <= limit) setStart(Math.round(value))
            }}
          />
        </label>
        <Button disabled={!start} onClick={() => setStart(Math.max(0, start - 12))}>
          上一段
        </Button>
        <Button disabled={start + 12 > limit} onClick={() => setStart(start + 12)}>
          下一段
        </Button>
        <span>全长 {stamp(pair.seconds)}</span>
      </Flex>
      {typeof current === 'string' ? (
        <Alert type="info" showIcon title={current} />
      ) : (
        <Blind key={start} clip={current} open={open} />
      )}
    </>
  )
}

type Props = { source: Source; file?: File; open: boolean; back: () => void }
export function StemPanel({ source, file, open, back }: Props) {
  const [part, setPart] = useState<Part>('voice')
  const [reference, setReference] = useState<File | undefined>(file)
  const [candidate, setCandidate] = useState<File>()
  const [pair, setPair] = useState<Stems>()
  const [pending, setPending] = useState(false)
  const [issue, setIssue] = useState('')
  const request = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => request.current?.abort(), [open])
  const automatic = part === 'voice' ? canRecover(source) : !!source.data.backing
  const builtin = part === 'voice' ? '从本机原录音恢复人声' : '使用曲库伴奏'
  async function load() {
    if (!candidate || request.current) return
    const task = new AbortController()
    request.current = task
    setIssue('')
    setPending(true)
    try {
      const value = await readPair(source, part, reference, candidate, task.signal)
      task.signal.throwIfAborted()
      setPair(value)
    } catch (e) {
      if (!task.signal.aborted)
        setIssue(
          e instanceof Error && !(e instanceof DOMException)
            ? e.message
            : '读取失败，请重新选择分轨。',
        )
    } finally {
      setPending(false)
      request.current = undefined
    }
  }
  return (
    <>
      <Flex align="center" gap={8} justify="space-between" wrap>
        <strong className="vocal-title">分轨对照 · {source.song.title}</strong>
        <Button disabled={pending} onClick={pair ? () => setPair(undefined) : back}>
          {pair ? '重选分轨' : '返回复核'}
        </Button>
      </Flex>
      {pair ? (
        <>
          <p>
            单听{names[part]}，每段最长 12 秒。两版从相同位置播放，已匹配响度。
            {part === 'voice' ? '留意换气、字尾和伴奏串入。' : '留意残留的人声和丢失的乐器。'}
          </p>
          <Fragments pair={pair} initial={scoreRange(source.song).initial} open={open} />
        </>
      ) : (
        <>
          <div className="vocal-row">
            单独比较
            <Segmented
              aria-label="对照声部"
              disabled={pending}
              value={part}
              options={[
                { value: 'voice', label: '人声' },
                { value: 'band', label: '伴奏' },
              ]}
              onChange={(p: Part) => {
                setPart(p)
                setReference(p === 'voice' ? file : undefined)
                setCandidate(undefined)
                setIssue('')
              }}
            />
          </div>
          <p>
            选同一录音的两份{names[part]}，保留相同的开头空白和时长。请用 PCM16 WAV，最长 6
            分钟，每份不超过 64 MiB。
          </p>
          {[true, false].map((first) => {
            const label = first ? '基准轨' : '对照轨'
            const item = first ? reference : candidate
            const choose = first ? setReference : setCandidate
            return (
              <Flex key={label} gap={10} align="center" wrap className="vocal-input">
                <strong>{label}</strong>
                <span className="vocal-file">
                  {item?.name ?? (first && automatic ? builtin : '请选择' + names[part] + ' WAV')}
                </span>
                {first && automatic && item && (
                  <Button
                    disabled={pending}
                    type="text"
                    onClick={() => {
                      setReference(undefined)
                      setIssue('')
                    }}
                  >
                    恢复默认
                  </Button>
                )}
                <LocalUpload
                  accept=".wav"
                  disabled={pending}
                  onFiles={(files) => {
                    choose(files[0])
                    setIssue('')
                  }}
                >
                  <Button icon={<UploadOutlined aria-hidden />} disabled={pending}>
                    {item ? '替换' : '选择'}
                    {label}
                  </Button>
                </LocalUpload>
              </Flex>
            )
          })}
          {issue && <Alert type="warning" showIcon title={issue} />}
          <Flex justify="space-between" align="center" wrap gap={8}>
            <p>只在本机试听，退出后清除本轮选择。</p>
            <Flex gap={6}>
              {pending && <Button onClick={() => request.current?.abort()}>取消读取</Button>}
              <Button
                type="primary"
                aria-label="准备盲听"
                aria-busy={pending}
                loading={pending}
                disabled={!candidate || (!reference && !automatic)}
                onClick={() => void load()}
              >
                准备盲听
              </Button>
            </Flex>
          </Flex>
        </>
      )}
    </>
  )
}
