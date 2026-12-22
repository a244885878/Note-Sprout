import { useMemo, useState, useSyncExternalStore } from 'react'
import { Button } from 'antd'
import { EditOutlined } from '@ant-design/icons'
import type { Session } from '../piano/session'
import type { Selection } from '../score/SongControls'
import { cueAt, lyricTimeline } from './timeline'
import LyricEditor from './LyricEditor'
import './lyrics.css'

export default function Lyrics({
  selection,
  session,
  index,
}: {
  selection: Selection
  session: Session
  index: number
}) {
  const { song, score, clock } = selection
  const key = JSON.stringify([
    'notesprout.lyrics',
    song.title,
    song.author,
    song.solo.bpm,
    song.solo.totalSlots,
  ])
  const [raw, setRaw] = useState(() => {
    try {
      const saved = localStorage.getItem(key) ?? ''
      if (saved) lyricTimeline(song, saved)
      return saved
    } catch {
      return ''
    }
  })
  const [edit, setEdit] = useState(false)
  const cues = useMemo(() => lyricTimeline(song, raw), [song, raw])
  const followsClock =
    session.mode === 'demo' ||
    session.mode === 'perform' ||
    (session.mode === 'practice' && !!session.heldBy)
  const playing = session.mode !== 'idle' && session.mode !== 'complete'
  const read = () =>
    cueAt(cues, followsClock ? clock.read() : score.notes[index]!.start * score.eighth)
  const cue = useSyncExternalStore(clock.subscribe, read, read)
  const words = cue?.words ?? []
  const preview = !playing || (session.mode === 'perform' && session.countIn > 0)
  function save(value: string) {
    if (value) localStorage.setItem(key, value)
    else localStorage.removeItem(key)
    setRaw(value)
    setEdit(false)
  }
  return (
    <div className="lyrics">
      <span>
        {cue?.solfege
          ? '唱名'
          : raw && raw === song.practiceText
            ? '原创练唱词'
            : raw
              ? '歌词'
              : '歌词示例'}
      </span>
      <p
        aria-label={words.join(cue?.solfege ? ' ' : '')}
        className={cue?.solfege ? 'solfege' : 'words'}
      >
        {words.length ? (
          words.map((word, i) => (
            <span
              aria-hidden="true"
              key={i}
              className={
                preview ? '' : i === cue?.active ? 'sing' : i < (cue?.active ?? 0) ? 'sung' : ''
              }
            >
              {word}
            </span>
          ))
        ) : (
          <span>
            {!cue
              ? '前奏'
              : !cues.some((item) => item.line > cue.line && item.words.length)
                ? '尾奏'
                : '间奏'}
          </span>
        )}
      </p>
      {!playing && (
        <Button
          type="text"
          icon={<EditOutlined aria-hidden="true" />}
          aria-label={raw ? '编辑歌词' : '添加歌词'}
          onClick={() => setEdit(true)}
        >
          {raw ? '编辑歌词' : '添加歌词'}
        </Button>
      )}
      {edit && <LyricEditor raw={raw} song={song} save={save} close={() => setEdit(false)} />}
    </div>
  )
}
