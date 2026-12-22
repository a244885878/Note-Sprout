import { useContext, useEffect, useRef, useState } from 'react'
import { Button, Popconfirm, Tag } from 'antd'
import {
  CheckOutlined,
  DeleteOutlined,
  EditOutlined,
  SoundOutlined,
  ReadOutlined,
} from '@ant-design/icons'
import { originalFile } from './cache'
import { useCollection, lyricLabel, PreviewVolume, type Entry } from './context'
import LyricEditor from '../lyrics/LyricEditor'

function Original({ id }: { id: string }) {
  const [url, setUrl] = useState<string>()
  const volume = useContext(PreviewVolume)
  const player = useRef<HTMLAudioElement>(null)
  useEffect(() => {
    if (player.current) {
      player.current.volume = volume
      player.current.muted = volume === 0
    }
  }, [url, volume])
  useEffect(() => {
    let current = true
    let src: string | undefined
    originalFile(id)
      .then((file) => {
        if (current) {
          src = file ? URL.createObjectURL(file) : ''
          setUrl(src)
        }
      })
      .catch(() => {
        if (current) setUrl('')
      })
    return () => {
      current = false
      if (src) URL.revokeObjectURL(src)
    }
  }, [id])
  return url ? (
    <audio ref={player} controls src={url} aria-label="原音频" />
  ) : (
    <small>{url === '' ? '无法读取原音频' : '正在读取原音频…'}</small>
  )
}

export default function SongRow({
  entry,
  selected,
  choose,
}: {
  entry: Entry
  selected: boolean
  choose: () => void
}) {
  const { song, raw, data } = entry
  const { remove, saveWords, ready } = useCollection()
  const [editing, setEditing] = useState(false)
  const [listening, listen] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const original = song.source === 'original'
  const label = lyricLabel(entry)
  async function deleteSong() {
    setSaving(true)
    setError('')
    try {
      await remove(entry)
    } catch (e) {
      setError(e instanceof Error ? e.message : '请重试。')
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="song-entry" data-current={selected}>
      <div className="shelf-row">
        <button
          className="row-title"
          type="button"
          aria-label={'选择曲目 ' + song.title}
          onClick={choose}
        >
          <span className="score-stamp" data-source={song.source}>
            <ReadOutlined aria-hidden="true" />
          </span>
          <span className="row-main">
            <span>
              <strong title={song.title}>{song.title}</strong>
              <Tag variant="filled" className={original ? 'original-tag' : 'external-tag'}>
                {original ? '原创' : '第三方'}
              </Tag>
            </span>
            <small>
              {song.author || '作者未知'} · {song.format ?? (original ? '自己作曲' : '本地谱')}{' '}
              {song.draft ? '· 简化谱' : ''}
            </small>
          </span>
        </button>
        <span className="row-stats">
          {song.solo.bpm} BPM<small>{song.solo.measures.length} 小节</small>
        </span>
        <Button
          type="text"
          className="word-status"
          data-empty={label === '无歌词'}
          aria-label={
            song.title + '，' + label + '，' + (label === '无歌词' ? '添加歌词' : '编辑歌词')
          }
          disabled={!ready}
          onClick={() => setEditing(true)}
        >
          {label}
          <EditOutlined aria-hidden="true" />
        </Button>
        <Button className="select-entry" type={selected ? 'text' : 'default'} onClick={choose}>
          {selected ? (
            <>
              <CheckOutlined aria-hidden="true" />
              当前
            </>
          ) : (
            '选用'
          )}
        </Button>
        {data && (
          <Popconfirm
            title={'删除《' + song.title + '》？'}
            description="同时删除本机缓存的曲谱、歌词和音频。原文件不受影响。"
            okText="确认删除"
            cancelText="取消"
            okButtonProps={{ danger: true, loading: saving }}
            onConfirm={deleteSong}
          >
            <Button
              disabled={!ready}
              type="text"
              className="delete-song"
              icon={<DeleteOutlined aria-hidden="true" />}
              aria-label={'删除 ' + song.title}
            />
          </Popconfirm>
        )}
      </div>
      {song.format === '音频' && (
        <div className="original-audio">
          <Button
            type="link"
            size="small"
            icon={<SoundOutlined aria-hidden="true" />}
            onClick={() => listen((v) => !v)}
          >
            {listening ? '收起原音' : '试听原音'}
          </Button>
          {listening && <Original id={entry.id} />}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {editing && (
        <LyricEditor
          raw={raw}
          song={song}
          save={(value) => saveWords(entry, value)}
          close={() => setEditing(false)}
        />
      )}
    </div>
  )
}
