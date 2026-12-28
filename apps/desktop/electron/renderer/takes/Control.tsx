import { lazy, Suspense, useEffect, useState } from 'react'
import { Button, Tooltip, message } from 'antd'
import type { Piano } from '../DesktopTools'
import { studio } from '../audio'
import type { Snapshot, Source } from '../../host/takes/model'
import { elapsed } from './time'
import './control.css'

const Dialog = lazy(() => import('./Dialog'))

function settings(p: Piano, guitar: boolean): Snapshot {
  const s = p.session
  return {
    mode: s.mode,
    tone: guitar ? 'acoustic' : p.tone,
    speed: p.controls.speed,
    pitch: p.selection.score.transposition ?? 0,
    part: p.selection.arrangement,
    position: 'index' in s ? (s.index ?? -1) : -1,
    paused: 'paused' in s && !!s.paused,
    waiting: s.mode === 'practice' && !s.heldBy,
    guitar,
    backing: p.selection.bandEnabled,
  }
}
async function source(p: Piano, settings: Snapshot): Promise<Source> {
  const { song, score } = p.selection
  const body = JSON.stringify([song.localId, score.bpm, score.notes, score.demo])
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))
  const revision = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join(
    '',
  )
  return {
    name:
      song.title
        .replace(/[\p{Cc}]/gu, ' ')
        .trim()
        .slice(0, 120) || '自由演奏',
    revision,
    settings,
  }
}

function Time({ start }: { start: number }) {
  const [value, set] = useState(0)
  useEffect(() => {
    const tick = () => set(Math.max(0, performance.now() - start) / 1000)
    tick()
    const timer = setInterval(tick, 300)
    return () => clearInterval(timer)
  }, [start])
  return <span>{elapsed(value)}</span>
}

export function useTake(piano: Piano, guitar: boolean, hidden: boolean) {
  const audio = studio()
  const api = audio?.native ? audio.takes : undefined
  const [open, show] = useState(false)
  const [start, setStart] = useState<number>()
  const [busy, setBusy] = useState(false)
  const [notice, holder] = message.useMessage()
  const active = start !== undefined
  useEffect(
    () =>
      api?.onEnd((info) => {
        setStart(undefined)
        setBusy(false)
        if (info.reason === 'saved' && info.frames) void notice.success('已保存到「录音与作品」')
        else if (info.frames)
          void notice.warning(
            info.reason === 'storage'
              ? '写入中断，已保留录好的部分。请检查磁盘空间。'
              : '录音中断，已保留录好的部分。',
          )
        else void notice.warning('没有录到音频，请检查输出设备与磁盘空间。')
      }),
    [api, notice],
  )

  const state = active ? JSON.stringify(settings(piano, guitar)) : ''
  useEffect(() => {
    if (state) api?.mark(JSON.parse(state))
  }, [api, state])
  async function begin() {
    if (!api) return false
    const result = await api.start(await source(piano, settings(piano, guitar)))
    if (result) setStart(performance.now())
    return result
  }
  async function stop() {
    if (busy || !api) return
    setBusy(true)
    try {
      await api.stop()
      setStart(undefined)
    } catch {
      void notice.error('未能确认保存情况，请打开录音列表检查。')
    } finally {
      setBusy(false)
    }
  }
  const stopButton = active && (
    <Tooltip title="停止并保存到本机">
      <Button
        type="default"
        className="take-stop"
        danger
        aria-label="停止录音"
        loading={busy}
        onClick={() => void stop()}
        icon={<span className="take-square" aria-hidden />}
      >
        <Time start={start} />
      </Button>
    </Tooltip>
  )

  return {
    active,
    stopButton,
    button:
      !api || guitar
        ? null
        : active
          ? stopButton
          : !hidden && (
              <Tooltip title="录音与作品">
                <Button
                  aria-label="录音与作品"
                  type="text"
                  icon={<span aria-hidden className="take-dot" />}
                  onClick={() => {
                    piano.controls.openLibrary()
                    show(true)
                  }}
                >
                  录音
                </Button>
              </Tooltip>
            ),
    dialog: (
      <>
        {holder}
        {api && open && (
          <Suspense fallback={null}>
            <Dialog
              api={api}
              volume={piano.volume / 100}
              recorded={!!piano.selection.song.backing && piano.selection.bandEnabled}
              begin={begin}
              close={() => show(false)}
            />
          </Suspense>
        )}
      </>
    ),
  }
}
