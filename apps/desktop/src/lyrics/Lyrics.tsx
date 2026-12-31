import { useMemo, useState, useSyncExternalStore } from 'react'
import { Button } from 'antd'
import { EditOutlined, FileTextOutlined } from '@ant-design/icons'
import type { Session } from '../piano/session/session'
import type { Selection } from '../score/stand/SongControls'
import {
  cueAt,
  entryPrompt,
  instrumentalLabel,
  lyricGap,
  lyricPosition,
  lyricTimeline,
} from './timing/timeline'
import { hasWords, useCollection } from '../collection/store/context'
import { lyricSource, sectionLabel } from './source/source'
import LyricEditor from './LyricEditor'
import './Lyrics.scss'

export default function Lyrics({
  selection,
  session,
  index,
}: {
  selection: Selection
  session: Session
  index: number
}) {
  const { song, score, clock, restored } = selection
  const timing = useMemo(() => lyricSource(song, restored), [song, restored])
  const { entries, saveWords, ready } = useCollection()
  const row = entries.find((item) => (song.localId ? item.id === song.localId : item.song === song))
  const raw = row?.raw ?? ''
  const timed = row?.aligned ?? raw
  const hasLyrics = row && hasWords(row)
  const action = hasLyrics ? '编辑歌词' : '添加歌词'
  const [edit, setEdit] = useState(false)
  const cues = useMemo(() => lyricTimeline(timing, timed), [timing, timed])
  const playing = session.mode !== 'idle' && session.mode !== 'complete'
  const noteStart = score.notes[index]!.start * score.eighth
  const time = () => lyricPosition(session, noteStart, clock.read())
  const read = () => cueAt(cues, time())
  const cue = useSyncExternalStore(clock.subscribe, read, read)
  const gap = hasLyrics && cue ? lyricGap(cues, cue) : undefined
  const paused = (session.mode === 'demo' || session.mode === 'perform') && session.paused
  const words = cue?.words ?? []
  const fingering = score.picking?.get(index)?.fingering
  const section = sectionLabel(timing, score.notes[index]!.measure)
  const preview = !playing || (session.mode === 'perform' && session.countIn > 0)
  const prompt = useMemo(
    () => (!hasLyrics && selection.arrangement === 'vocal' ? entryPrompt(timing) : undefined),
    [timing, hasLyrics, selection.arrangement],
  )
  const readPrompt = () => (preview ? undefined : prompt?.(time()))
  const entry = useSyncExternalStore(clock.subscribe, readPrompt, readPrompt)
  return (
    <div className="lyrics">
      <span className={fingering && words.length ? 'string-hint' : undefined}>
        {fingering
          ? words.length
            ? fingering.replaceAll('、', '\n')
            : score.transposition
              ? '原谱指法'
              : '吉他指法'
          : raw && raw === song.practiceText
            ? '原创练唱词'
            : row?.aligned
              ? '歌词 · 已对齐'
              : song.backing && raw && !/\[\d+:/.test(raw)
                ? '歌词 · 估算'
                : '歌词'}
      </span>
      <p aria-label={words.length ? words.join('') : undefined}>
        {fingering && !words.length ? (
          <span>{fingering}</span>
        ) : entry ? (
          <span className="sing">{entry}</span>
        ) : gap ? (
          <span className="lyric-gap">
            {gap.previous && <span>上句「{gap.previous}」</span>}
            <small>第 {gap.measure} 小节待补词</small>
          </span>
        ) : cue?.missing ? (
          <span className="missing">
            <FileTextOutlined aria-hidden="true" />
            {section && section + ' · '}
            {song.backing ? '暂无歌词，可添加 LRC 或 TXT' : '暂未上传歌词'}
          </span>
        ) : words.length ? (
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
          <span>{section ?? instrumentalLabel(cues, cue)}</span>
        )}
      </p>
      {(!playing || paused) && row && (
        <Button
          type="text"
          aria-label={action}
          disabled={!ready}
          icon={<EditOutlined aria-hidden="true" />}
          onClick={() => setEdit(true)}
        >
          {action}
        </Button>
      )}
      {edit && row && (
        <LyricEditor
          raw={raw}
          measure={gap?.measure}
          song={song}
          aligned={row.aligned}
          save={(text, aligned) => saveWords(row, text, aligned)}
          close={() => setEdit(false)}
        />
      )}
    </div>
  )
}
