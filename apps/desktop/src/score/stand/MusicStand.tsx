import { LeftOutlined, RightOutlined, ReloadOutlined } from '@ant-design/icons'
import { Button, Flex, Segmented, Tooltip } from 'antd'
import { useState } from 'react'
import type { Session } from '@/piano/session/session'
import { needsVoiceReview } from '../../transcribe/pipeline/restore'
import SongControls, { ImmersiveActions, type Controls, type Selection } from './SongControls'
import Guide from '../guide/Guide'
import Lyrics from '../../lyrics/Lyrics'
import Score from '../notation/Score'
import type { Notation } from '../notation/numbered'
import WindowScene from '../window/WindowScene'
import './MusicStand.scss'
import './Immersion.scss'
import '../notation/NumberedSymbols.scss'

const notationKey = 'notesprout.notation'
function savedNotation(): Notation {
  try {
    return localStorage.getItem(notationKey) === 'numbered' ? 'numbered' : 'staff'
  } catch {
    return 'staff'
  }
}

interface Props {
  session: Session
  hints: boolean
  compact: boolean
  browse: (index?: number) => void
  controls: Controls
  selection: Selection
}

export default function MusicStand({
  session,
  controls,
  hints,
  compact,
  browse,
  selection,
}: Props) {
  const { score, song, arrangement } = selection
  const [notation, setNotation] = useState(savedNotation)
  const alternate = notation === 'staff' ? '简谱' : '五线谱'
  function changeNotation(value: Notation) {
    setNotation(value)
    try {
      localStorage.setItem(notationKey, value)
    } catch {
      // 禁用本地存储时，当前页面内的选曲和演奏仍沿用这次选择。
    }
  }
  const immersive = controls.immersion?.active
  const { notes, pageFor, measures } = score
  const complete = session.mode === 'complete'
  const current = complete ? undefined : session.index
  const playing = !complete && session.mode !== 'idle'
  // 旧谱重算后音符数量和顺序都可能改变，加载提示出现前也不能保存旧索引。
  const restoring = needsVoiceReview(song) && controls.unavailable && !controls.backingError
  const canBrowse = !playing && !restoring
  const perPage = compact ? 2 : 4
  const reviewing = complete && session.finished !== 'demo'
  const index = reviewing ? notes.length - 1 : (current ?? 0)
  const { page, first, total } = pageFor(index, perPage)
  const harmony = selection.restored?.harmony ?? song.harmony
  const bar = harmony?.[notes[index]!.measure]
  const paused = (session.mode === 'perform' || session.mode === 'demo') && session.paused
  const label = paused
    ? '已暂停'
    : bar?.section ||
      score.picking?.get(index)?.section ||
      {
        idle: current === undefined ? '全曲' : '已选起点',
        practice: '练习中',
        perform: '演奏中',
        demo: '示范中',
        complete: '全曲',
      }[session.mode]
  const canReset = reviewing || (session.mode === 'idle' && current !== undefined)
  function turn(delta: number) {
    const start = measures[first + delta * perPage]?.[0]
    if (start) browse(start.index)
  }

  return (
    <section
      ref={controls.immersion?.stand}
      className="sheet"
      aria-labelledby={immersive ? undefined : 'piece-name'}
      aria-label={immersive ? song.title : undefined}
    >
      <div className="piece" inert={immersive} aria-hidden={immersive || undefined}>
        <WindowScene />
        <SongControls selection={selection} session={session} controls={controls} />
      </div>
      <div className="paper">
        <Flex className="reading" justify="flex-end" align="center">
          <div className="tracker">
            <div className="measure-info">
              {immersive && (
                <Tooltip title={song.title} placement="bottomLeft">
                  <span className="playing-title" tabIndex={0}>
                    {song.title}
                  </span>
                </Tooltip>
              )}
              <div className="measure-position">
                <b>
                  <span className="beats" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                  {controls.oldScore && !controls.backingError && '旧谱 · '}
                  {label}
                </b>
                <span>
                  第 {notes[index]!.measure + 1} / {measures.length} 小节
                </span>
              </div>
              <div className="measure-line">
                <i
                  style={{
                    width:
                      100 * (complete && reviewing ? 1 : notes[index]!.start / score.totalSlots) +
                      '%',
                  }}
                />
              </div>
            </div>
            {(canReset || session.mode === 'practice') && (
              <Button
                className="rewind"
                aria-label={session.mode === 'practice' ? '从头练习' : '回到开头'}
                type="text"
                icon={<ReloadOutlined />}
                onClick={() =>
                  session.mode === 'practice' ? controls.restart('practice') : browse()
                }
              >
                {session.mode === 'practice' ? '从头练习' : '回到开头'}
              </Button>
            )}
          </div>
          <div role="status" className="cue">
            {immersive && session.mode === 'perform' && session.countIn > 0 && !paused ? (
              <b className="ready-beat">
                预备 <strong>{session.countIn}</strong>
              </b>
            ) : (
              <Guide
                suggestion={controls.suggestion}
                oldScore={controls.oldScore}
                reviewFallback={controls.reviewFallback}
                preparing={controls.preparing}
                backingError={controls.backingError}
                score={score}
                arrangement={arrangement}
                speed={controls.speed}
                session={session}
                hints={hints}
              />
            )}
          </div>
          <Segmented<Notation>
            className="notation-choice"
            aria-label="记谱方式"
            value={notation}
            onChange={changeNotation}
            options={[
              { label: '五线谱', value: 'staff' },
              { label: '简谱', value: 'numbered' },
            ]}
          />
          <Button
            className="notation-toggle"
            type="text"
            aria-label={'切换到' + alternate}
            onClick={() => changeNotation(notation === 'staff' ? 'numbered' : 'staff')}
          >
            {alternate}
          </Button>
          {immersive ? (
            <ImmersiveActions session={session} controls={controls} />
          ) : (
            <nav aria-label="谱面翻页">
              <Tooltip title="上一页">
                <Button
                  type="text"
                  aria-label="上一页"
                  icon={<LeftOutlined />}
                  disabled={!canBrowse || page === 0}
                  onClick={() => turn(-1)}
                />
              </Tooltip>
              <span className="page-number">
                {page + 1} / {total} 页
              </span>
              <Tooltip title="下一页">
                <Button
                  type="text"
                  aria-label="下一页"
                  icon={<RightOutlined />}
                  disabled={!canBrowse || page + 1 === total}
                  onClick={() => turn(1)}
                />
              </Tooltip>
            </nav>
          )}
        </Flex>
        <div className="notation">
          <Score
            score={score}
            notation={notation}
            title={song.title}
            chords={arrangement === 'vocal' ? harmony : undefined}
            current={current}
            speed={controls.speed}
            hints={hints}
            first={first}
            perPage={perPage}
            browse={canBrowse ? browse : undefined}
          />
        </div>

        <Lyrics
          key={song.localId ?? song.title}
          selection={selection}
          session={session}
          index={index}
        />
      </div>
    </section>
  )
}
