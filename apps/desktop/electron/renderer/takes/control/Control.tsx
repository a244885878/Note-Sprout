import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Button, Tooltip, message } from 'antd'
import type { Piano } from '../../studio/DesktopTools'
import type { Calibration } from '../../media/calibrate'
import { openMicrophone, type Microphone } from '../../media/microphone'
import { beginMedia, endMedia } from '../../media/tap'
import { studio } from '../../playback/audio'
import type { Snapshot, Source } from '../../../host/takes/model'
import { elapsed } from '../dialog/time'
import './Control.scss'

const Dialog = lazy(() => import('../dialog/Dialog'))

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
  const [value, set] = useState(() => Math.max(0, performance.now() - start) / 1000)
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
  const mic = useRef<Microphone | undefined>(undefined)
  const request = useRef<AbortController | undefined>(undefined)
  const [vocals, setVocals] = useState(false)
  const [notice, holder] = message.useMessage()
  const active = start !== undefined
  function release() {
    request.current?.abort()
    request.current = undefined
    const live = mic.current
    mic.current = undefined
    live?.stop()
    return endMedia().finally(() => live?.close())
  }
  useEffect(() => {
    const off = audio?.onInterrupt(() => {
      void release()
    })
    return () => {
      off?.()
      void release()
    }
  }, [audio])
  useEffect(
    () =>
      api?.onEnd((info) => {
        void release()
        setVocals(false)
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
  async function begin(voice: boolean, signal: AbortSignal, calibration?: Calibration) {
    if (!api || !audio) return false
    const pending = new AbortController()
    request.current = pending
    const cancel = () => {
      pending.abort()
      if (request.current === pending) api.releaseMicrophone()
    }
    signal.addEventListener('abort', cancel, { once: true })
    let started = false
    try {
      const info = await source(piano, settings(piano, guitar))
      pending.signal.throwIfAborted()
      if (voice) {
        const input = await openMicrophone(audio, pending.signal)
        if (pending.signal.aborted) input.close()
        pending.signal.throwIfAborted()
        mic.current = input
        info.voiceRate = input.rate
        if (calibration && input.rate === calibration.inputRate)
          info.voiceOffsetMs = calibration.offsetMs
        else if (calibration)
          void notice.warning('输入采样率已变化，已忽略校准值。可在作品中手动对齐。')
      }
      pending.signal.throwIfAborted()
      if (!(await api.start(info))) return false
      if (pending.signal.aborted || (voice && !mic.current?.live())) {
        api.lostInput()
        return false
      }
      started = true
      setVocals(voice)
      setStart(performance.now())
      beginMedia()
      return true
    } finally {
      signal.removeEventListener('abort', cancel)
      if (!started && request.current === pending) await release()
    }
  }
  async function stop() {
    if (busy || !api) return
    setBusy(true)
    try {
      await release()
      await api.stop()
      setStart(undefined)
    } catch {
      void notice.error('未能确认保存情况，请打开录音列表检查。')
    } finally {
      setBusy(false)
    }
  }
  const stopButton = active && (
    <Tooltip title={vocals ? '正在录人声 · 停止并保存到本机' : '停止并保存到本机'}>
      <Button
        type="default"
        className="take-stop"
        danger
        aria-label="停止录音"
        aria-description={vocals ? '演奏和人声录制中' : '演奏录制中'}
        loading={busy}
        onClick={() => void stop()}
        icon={<span className="take-square" aria-hidden />}
      >
        {vocals && <strong className="take-voice">人声</strong>}
        <Time start={start} />
      </Button>
    </Tooltip>
  )

  return {
    active,
    stop,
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
            <Dialog api={api} volume={piano.volume / 100} begin={begin} close={() => show(false)} />
          </Suspense>
        )}
      </>
    ),
  }
}
