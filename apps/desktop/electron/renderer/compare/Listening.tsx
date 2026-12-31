import { useState } from 'react'
import { Alert, Button, Flex, Segmented, Switch } from 'antd'
import {
  CaretRightOutlined,
  PauseOutlined,
  ReloadOutlined,
  RetweetOutlined,
} from '@ant-design/icons'
import { studio } from '../playback/audio'
import { WholeStrip } from './WholeStrip'
import type { Clip, ShortClip } from './playback/render'
import {
  isPerformance,
  versionsFor,
  experiments,
  withSamples,
  type Playing,
} from './listening/subjects'
import { rate } from './listening/levels'
import { usePair } from './listening/usePair'
import { Ratings } from './Journal'
import { stamp } from './listening/plan'
import { validMarks, type Ballot, type Marks } from './listening/results'

function Strip({ clip, cursor }: { clip: ShortClip; cursor: number }) {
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
  onRetry,
}: {
  clip: Clip
  volume: number
  open: boolean
  trial: Trial
  onRetry: () => void
  record: (ballot: Ballot) => void
}) {
  const {
    reversed,
    choice,
    choose,
    ensemble,
    includeBand,
    pair,
    vote,
    setVote,
    playing,
    cursor,
    error,
    pause,
    play,
    again,
    rewind,
    seek,
    starting,
    heardShare,
  } = usePair(clip, volume, open)
  const [scores, setScores] = useState<{ solo: Marks; band: Marks }>({ solo: {}, band: {} })
  const mode = ensemble ? 'band' : 'solo'
  const marks = scores[mode]
  const versions = versionsFor(clip.piano)
  const live = clip.piano === 'recorded' ? 'layers' : clip.piano
  const labels = reversed ? [...versions].reverse() : versions
  return (
    <>
      {'whole' in clip ? (
        <WholeStrip clip={clip} cursor={cursor} seek={seek} />
      ) : (
        <Strip clip={clip} cursor={cursor} />
      )}
      <Flex justify="space-between" align="center" wrap gap={12}>
        <Flex gap={8}>
          <Button
            type="primary"
            aria-label={playing ? '暂停对照' : '播放对照'}
            icon={playing ? <PauseOutlined /> : <CaretRightOutlined />}
            loading={starting}
            onClick={playing ? pause : play}
          >
            {playing ? '暂停' : cursor ? '继续' : '播放'}
          </Button>
          <Button aria-label="从头试听" icon={<ReloadOutlined />} onClick={rewind}>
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
          onChange={choose}
        />
        {clip.band ? (
          <label className="comparison-band">
            加入伴奏
            <Switch aria-label="加入伴奏" checked={ensemble} onChange={includeBand} />
          </label>
        ) : (
          <span className="comparison-solo">钢琴独奏</span>
        )}
      </Flex>
      {error && (
        <Alert
          type="error"
          showIcon
          title="试听中断，请检查音频设备或重新准备。"
          action={
            <Button size="small" onClick={onRetry}>
              重新准备
            </Button>
          }
        />
      )}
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
            {heardShare && (
              <span>
                有琴声的部分已听 A {heardShare[0]}% · B {heardShare[1]}%
              </span>
            )}
            <Ratings marks={marks} change={(next) => setScores({ ...scores, [mode]: next })} />
            <Flex gap={8} wrap>
              {['更喜欢 A', '更喜欢 B', '听不出区别'].map((label, i) => (
                <Button
                  key={label}
                  disabled={pair !== 3 || !volume || !validMarks(marks)}
                  onClick={() => {
                    record({ pick: i, reversed, ensemble, marks, heardShare })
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
            {clip.detail && <span>{clip.detail} 试用仅用于本曲原调钢琴示范。</span>}
            <Flex gap={8} wrap>
              {live !== 'original' &&
                studio()?.native &&
                (trial.current !== live ||
                  ((withSamples(live) || isPerformance(live)) && trial.changed)) && (
                  <Button type="primary" loading={trial.busy} onClick={() => trial.change(live)}>
                    在演奏室试用{experiments[live]}
                  </Button>
                )}
              <Button
                icon={<RetweetOutlined aria-hidden />}
                onClick={() => {
                  again()
                  setScores({ solo: {}, band: {} })
                }}
              >
                重新打乱
              </Button>
            </Flex>
          </>
        )}
      </div>
    </>
  )
}
