import { useContext, useEffect, useRef, useState } from 'react'
import { Alert, Button, Flex, Segmented, Switch } from 'antd'
import { CaretRightOutlined, PauseOutlined, ReloadOutlined } from '@ant-design/icons'
import { PreviewSettings } from '../../../../src/collection/store/context'
import { studio } from '../../playback/audio'
import { createAudition } from '../../compare/playback/player'
import { preview } from './preview'
import { changeable, type Item } from '../analysis/changes'
import type { Session } from '../review/input'

export function Listen({
  session,
  edge,
  open,
  compareAt,
}: {
  session: Session
  edge: Item
  open: boolean
  compareAt?: number
}) {
  const { volume } = useContext(PreviewSettings)
  const [tracks, setTracks] = useState<Awaited<ReturnType<typeof preview>>>()
  const [choice, setChoice] = useState(0)
  const [band, setBand] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [issue, setIssue] = useState('')
  const [revision, retry] = useState(0)
  const player = useRef<ReturnType<typeof createAudition> | undefined>(undefined)
  useEffect(() => {
    if (!open) {
      setPlaying(false)
      return
    }
    const request = new AbortController()
    const timer = setTimeout(() => {
      void preview(session, edge, request.signal, compareAt)
        .then((tracks) => {
          if (!request.signal.aborted) setTracks(tracks)
        })
        .catch(() => {
          if (!request.signal.aborted) setIssue('未能准备这一段，请重试或换一处。')
        })
    }, 160)
    const close = () => {
      player.current?.close()
      player.current = undefined
      setPlaying(false)
    }
    const unsubscribe = studio()?.onInterrupt(close)
    window.addEventListener('blur', close)
    return () => {
      clearTimeout(timer)
      request.abort()
      player.current?.close()
      player.current = undefined
      unsubscribe?.()
      window.removeEventListener('blur', close)
    }
  }, [open, session, edge, revision, compareAt])
  async function play(restart = false) {
    if (!tracks || !volume) return
    try {
      const control = (player.current ??= createAudition(tracks, false, volume, () =>
        setPlaying(false),
      ))
      if (restart) control.rewind()
      else if (playing) {
        control.pause()
        setPlaying(false)
        return
      }
      await control.play(choice, band)
      if (player.current === control) setPlaying(true)
    } catch {
      if (player.current) setIssue('试听输出不可用，请检查设备后重试。')
    }
  }
  if (issue)
    return (
      <Alert
        type="warning"
        showIcon
        title={issue}
        action={
          <Button
            onClick={() => {
              setTracks(undefined)
              setPlaying(false)
              setIssue('')
              retry((n) => n + 1)
            }}
          >
            重试
          </Button>
        }
      />
    )
  return (
    <Flex align="center" gap={12} wrap className="vocal-listen">
      <Segmented
        aria-label="复核试听"
        options={[
          { label: '人声', value: 2 },
          ...(compareAt !== undefined ? [{ label: '相似句', value: 3 }] : []),
          { label: '原谱', value: 0 },
          { label: '建议', value: 1, disabled: !changeable(edge) },
        ]}
        value={choice}
        onChange={(value) => {
          setChoice(value)
          player.current?.mix(value, band)
        }}
      />
      <Flex gap={6}>
        <Button
          type="primary"
          disabled={!tracks || !volume}
          loading={!tracks}
          onClick={() => void play()}
          aria-label={playing ? '暂停复核试听' : '播放复核试听'}
          icon={playing ? <PauseOutlined aria-hidden /> : <CaretRightOutlined aria-hidden />}
        >
          {playing ? '暂停' : '播放'}
        </Button>
        <Button
          disabled={!tracks || !volume}
          onClick={() => void play(true)}
          icon={<ReloadOutlined aria-hidden />}
        >
          重播
        </Button>
      </Flex>
      {session.samples && (
        <label>
          伴奏
          <Switch
            aria-label="复核加入伴奏"
            checked={choice < 2 && band}
            disabled={choice >= 2}
            onChange={(value) => {
              setBand(value)
              player.current?.mix(choice, value)
            }}
          />
        </label>
      )}
      {!volume && <span>演奏室已静音</span>}
    </Flex>
  )
}
