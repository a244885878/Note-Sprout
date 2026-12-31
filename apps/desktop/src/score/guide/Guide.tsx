import { guideNotes } from '../../piano/demo/fingering'
import { useEffect, useState } from 'react'
import { ArrowRightOutlined, SoundOutlined } from '@ant-design/icons'
import { pianoKeys } from '@notesprout/music-theory'
import type { ScoreData } from '../../library/score/score'
import type { Arrangement } from '../../library/score/arrangement'
import { legatoNext, type Session } from '@/piano/session/session'
import './Guide.scss'

function Hold({ seconds, legato }: { seconds: number; legato: boolean }) {
  const [release, setRelease] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setRelease(true), seconds * 1000)
    return () => window.clearTimeout(timer)
  }, [seconds])
  return (
    <span className="hold">
      <span className="meter">
        <i style={{ animationDuration: seconds + 's' }} />
      </span>
      {release ? (legato ? '接下一键' : '现在松手') : '按住'}
    </span>
  )
}

interface Props {
  score: ScoreData
  arrangement: Arrangement
  session: Session
  hints: boolean
  speed: number
  oldScore?: boolean
  reviewFallback?: boolean
  preparing?: boolean
  backingError?: boolean
  suggestion?: string
}

export default function Guide({
  session,
  hints,
  speed,
  score,
  arrangement,
  preparing,
  oldScore,
  reviewFallback,
  backingError,
  suggestion,
}: Props) {
  if (backingError) return <strong>伴奏读取失败，请切换到弹唱伴奏或重新导入</strong>
  if (preparing) return <b>正在准备演奏…</b>
  if (reviewFallback && session.mode === 'idle') return <strong>复核未完成，仍可按原谱演奏</strong>
  if (oldScore && session.mode === 'idle') return <strong>正在用旧谱，可在曲库重新识别</strong>
  if (session.mode === 'complete') {
    const label = { practice: '练习完成', perform: '演奏结束', demo: '示范结束' }
    return (
      <>
        <b>{label[session.finished]}</b>
        <span>
          {session.finished === 'demo'
            ? '已回到开头，可以跟谱练习了'
            : '点选音符，可以从那里再练一次'}
        </span>
      </>
    )
  }
  if (session.index === undefined && suggestion)
    return (
      <>
        <SoundOutlined />
        <b>自动推荐</b>
        <span>{suggestion}</span>
      </>
    )
  if (session.index === undefined)
    return (
      <>
        <SoundOutlined />
        <b>自由弹奏</b>
        <span>
          {arrangement === 'vocal' ? '跟着和弦弹，主旋律由你唱' : '点一下谱上的音符，看看怎么弹'}
        </span>
      </>
    )
  const { note, next } = guideNotes(score, session, session.index)
  const mistake =
    session.mode === 'practice' && pianoKeys.find((key) => key.midi === session.mistake)
  const countIn = session.mode === 'perform' && session.countIn
  const seconds = note.seconds / speed
  const paused = (session.mode === 'demo' || session.mode === 'perform') && session.paused
  const holding = session.mode === 'practice' && session.heldBy
  const mode = {
    idle: '从这里开始',
    demo: paused ? '示范已暂停' : '示范播放中',
    practice: '跟谱练习',
    perform: paused ? '演奏已暂停' : '正式演奏',
  }[session.mode]

  if (note.rest)
    return (
      <>
        <b>{countIn && !paused ? '预备 · ' + countIn : mode}</b>
        <span>休止，不用按键{next && <> · 下一音 {hints ? next.key.label : next.key.note}</>}</span>
      </>
    )
  return (
    <div className="playing-guide">
      <div className="instruction">
        {mistake ? (
          <strong>刚才弹了 {mistake.note}</strong>
        ) : (
          <b className="session-label">{countIn && !paused ? '预备 · ' + countIn : mode}</b>
        )}
        <span>
          <span className="touch-level" data-touch={note.touch}>
            <i aria-hidden="true">
              <i />
              <i />
              <i />
            </i>
            {note.touch}
          </span>{' '}
          约 {seconds.toFixed(1)} 秒
        </span>
        {countIn ? <em>首音</em> : null}
      </div>
      <span className="target">
        {hints && <kbd>{note.key.label}</kbd>}
        <span>{note.key.note}</span>
      </span>
      <div className="upcoming">
        {holding && (
          <Hold
            seconds={seconds}
            key={session.index + '-' + speed}
            legato={!!legatoNext(score, note.index) && next?.octave === note.octave}
          />
        )}
        {next && (
          <span className="next">
            <ArrowRightOutlined aria-hidden="true" />
            {next.octave !== note.octave ? (
              <span>
                <span className="long-label">下一音自动</span>换区
              </span>
            ) : (
              <span className="long-label">下一音</span>
            )}
            {hints ? (
              <>
                <kbd>{next.key.label}</kbd>
                <span className="next-name">{next.key.note}</span>
              </>
            ) : (
              next.key.note
            )}
          </span>
        )}
      </div>
    </div>
  )
}
