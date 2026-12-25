import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Button, Popconfirm, Tag, Tooltip } from 'antd'
import {
  CheckOutlined,
  DeleteOutlined,
  EditOutlined,
  SoundOutlined,
  SlidersOutlined,
  RedoOutlined,
  ReadOutlined,
} from '@ant-design/icons'
import sprout from '@/assets/sprout.svg'
import { canEnhance } from '../importer/native'
import { originalFile } from './cache'
import {
  useCollection,
  canRemove,
  lyricLabel,
  removalNote,
  PreviewSettings,
  type Entry,
} from './context'

function Original({ id }: { id: string }) {
  const [url, setUrl] = useState<string>()
  const { volume } = useContext(PreviewSettings)
  const player = useRef<HTMLAudioElement>(null)
  useLayoutEffect(() => {
    const audio = player.current
    if (!audio || !url) return
    audio.src = url
    return () => {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }
  }, [url])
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
    <audio ref={player} controls aria-label="原音频" />
  ) : (
    <small>{url === '' ? '无法读取原音频' : '正在读取原音频…'}</small>
  )
}

export default function SongRow({
  entry,
  selected,
  listening,
  toggleOriginal,
  openSource,
  choose,
  edit,
}: {
  entry: Entry
  selected: boolean
  listening: boolean
  toggleOriginal: () => void
  openSource: (action: 'recognize' | 'enhance') => void
  choose: () => void
  edit: () => void
}) {
  const { song } = entry
  const { remove, ready } = useCollection()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const original = song.source === 'original'
  const label = lyricLabel(entry)
  const title = useRef<HTMLElement>(null)
  const deleteTrigger = useRef<HTMLButtonElement>(null)
  const confirmId = useId()
  const [showTitle, setShowTitle] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [beside, setBeside] = useState(false)
  useLayoutEffect(() => {
    if (!confirmOpen) return
    const shortScreen = window.matchMedia('(min-width: 430px) and (max-height: 580px)')
    const reposition = () => setBeside(shortScreen.matches)
    reposition()
    shortScreen.addEventListener('change', reposition)
    return () => shortScreen.removeEventListener('change', reposition)
  }, [confirmOpen])

  function toggleConfirmation(open: boolean) {
    if (saving) return
    setConfirmOpen(open)
    const focused = document.activeElement
    if (!open && (focused === document.body || focused?.closest('.delete-song-confirm'))) {
      deleteTrigger.current?.focus({ preventScroll: true })
    }
  }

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
        <Button
          className="row-title"
          type="text"
          aria-label={'选择曲目 ' + song.title}
          onClick={choose}
        >
          <span className="score-stamp" data-source={song.source}>
            <ReadOutlined aria-hidden="true" />
          </span>
          <span className="row-main">
            <span>
              <Tooltip
                title={song.title}
                open={showTitle}
                onOpenChange={(open) => {
                  const text = title.current
                  setShowTitle(open && !!text && text.scrollWidth > text.clientWidth)
                }}
              >
                <strong ref={title}>{song.title}</strong>
              </Tooltip>
              <Tag variant="filled" className={original ? 'original-tag' : 'external-tag'}>
                {original ? '原创' : '第三方'}
              </Tag>
            </span>
            <small>
              {song.preset && '原作者 '}
              {song.author || '作者未知'} · {song.format ?? (original ? '自己作曲' : '本地谱')}{' '}
              {song.draft ? '· 简化谱' : ''}
            </small>
          </span>
        </Button>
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
          onClick={edit}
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
        {canRemove(entry) && (
          <Popconfirm
            classNames={{
              root: 'delete-song-confirm',
              container: 'delete-panel',
              title: 'delete-heading',
              content: 'delete-details',
            }}
            placement={beside ? 'left' : 'topRight'}
            align={{ overflow: { adjustY: true, shiftY: true, shiftX: true } }}
            getPopupContainer={(node) => node.closest<HTMLElement>('.ant-modal') ?? document.body}
            open={confirmOpen}
            onOpenChange={toggleConfirmation}
            destroyOnHidden
            icon={null}
            title={
              <div id={confirmId}>
                删除这首曲子？
                <strong>
                  <img src={sprout} alt="" />
                  {song.title}
                </strong>
              </div>
            }
            description={
              <div id={confirmId + '-details'}>
                <p>{removalNote(entry)}</p>
                <p>原文件不受影响，可重新导入。</p>
              </div>
            }
            okText="确认删除"
            cancelText="取消"
            cancelButtonProps={{
              size: 'middle',
              type: 'text',
              autoFocus: true,
              disabled: saving,
              'aria-describedby': confirmId + ' ' + confirmId + '-details',
            }}
            okButtonProps={{
              size: 'middle',
              type: 'default',
              danger: true,
              loading: saving,
              icon: <DeleteOutlined aria-hidden="true" />,
              'aria-describedby': confirmId,
            }}
            onConfirm={deleteSong}
          >
            <Button
              ref={deleteTrigger}
              disabled={!ready || saving}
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
            aria-expanded={listening}
            onClick={toggleOriginal}
          >
            {listening ? '收起原音' : '试听原音'}
          </Button>
          {(song.legacyInstrumental || song.legacyVoice) && (
            <Button
              type="link"
              size="small"
              icon={<RedoOutlined aria-hidden="true" />}
              disabled={!ready || saving}
              aria-label={'重新识别 ' + song.title}
              onClick={() => openSource('recognize')}
            >
              重新识别
            </Button>
          )}
          {entry.data && canEnhance(entry.data) && (
            <Button
              type="link"
              size="small"
              icon={<SlidersOutlined aria-hidden="true" />}
              disabled={!ready || saving}
              aria-label={'本机增强 ' + song.title}
              onClick={() => openSource('enhance')}
            >
              本机增强
            </Button>
          )}
          {listening && <Original id={entry.id} />}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
