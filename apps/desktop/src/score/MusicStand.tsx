import { LeftOutlined, RightOutlined, RollbackOutlined } from '@ant-design/icons'
import { Button, Card, Flex } from 'antd'
import type { Session } from '@/piano/session'
import SongControls, { type Controls, type Selection } from './SongControls'
import Guide from './Guide'
import Lyrics from '../lyrics/Lyrics'
import Score from './Score'
import WindowScene from './window/WindowScene'
import './windowsill.css'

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
  const { notes, pageFor, measures } = score
  const complete = session.mode === 'complete'
  const current = complete ? undefined : session.index
  const playing = !complete && session.mode !== 'idle'
  const perPage = compact ? 2 : 4
  const reviewing = complete && session.finished !== 'demo'
  const index = reviewing ? notes.length - 1 : (current ?? 0)
  const { page, first, total } = pageFor(index, perPage)
  const bar = song.harmony?.[notes[index]!.measure]
  const canReset = reviewing || (session.mode === 'idle' && current !== undefined)
  function turn(delta: number) {
    const start = measures[first + delta * perPage]?.[0]
    if (start) browse(start.index)
  }

  return (
    <section className="sheet" aria-labelledby="piece-name">
      <Card variant="borderless" className="piece">
        <WindowScene />
        <SongControls selection={selection} session={session} controls={controls} />
      </Card>
      <Flex className="reading" justify="flex-end" align="center">
        {bar && <span className="section-name">{bar.section}</span>}
        <div role="status" className="cue">
          <Guide
            score={score}
            arrangement={arrangement}
            speed={controls.speed}
            session={session}
            hints={hints}
          />
        </div>
        <nav aria-label="谱面翻页">
          {canReset && (
            <Button
              className="rewind"
              aria-label="回到开头"
              type="link"
              icon={<RollbackOutlined />}
              onClick={() => browse()}
            >
              <span>
                <span className="rewind-prefix">回到</span>开头
              </span>
            </Button>
          )}
          <Button
            type="text"
            aria-label="上一页"
            icon={<LeftOutlined />}
            disabled={playing || page === 0}
            onClick={() => turn(-1)}
          />
          <span className="page-number">
            {page + 1} / {total} 页
          </span>
          <Button
            type="text"
            aria-label="下一页"
            icon={<RightOutlined />}
            disabled={playing || page + 1 === total}
            onClick={() => turn(1)}
          />
        </nav>
      </Flex>
      <div className="notation">
        <Score
          score={score}
          title={song.title}
          chords={arrangement === 'vocal' ? song.harmony : undefined}
          current={current}
          speed={controls.speed}
          hints={hints}
          first={first}
          perPage={perPage}
          browse={playing ? undefined : browse}
        />
      </div>
      {song.source === 'personal' && (
        <Lyrics key={song.title} selection={selection} session={session} index={index} />
      )}
    </section>
  )
}
