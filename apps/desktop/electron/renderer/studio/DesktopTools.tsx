import { lazy, Suspense, useLayoutEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button, Tooltip } from 'antd'
import { SlidersOutlined } from '@ant-design/icons'
import { useTake } from '../takes/control/Control'
import { optionsFor } from '../singing/playback/live'
import Header from '../../../src/studio/Header'
import './DesktopTools.scss'
import type { usePiano } from '../../../src/piano/session/usePiano'

export type Piano = ReturnType<typeof usePiano>
const Guitar = lazy(() => import('../guitar/Dialog'))
const Singing =
  import.meta.env.MODE === 'desktop' ? lazy(() => import('../singing/Dialog')) : undefined

function GuitarMark() {
  return (
    <svg
      width="1.2em"
      height="1.2em"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M13 8.1c-2.2-1.2-4.1-.1-4.8 1.8-.5 1.5-1.2 1.3-2.6 1.8-3.6 1-4.1 4.8-1.1 7.8 3 3 6.8 2.5 7.8-1.1.5-1.4.3-2.1 1.8-2.6 1.9-.7 3-2.6 1.8-4.8" />
      <path d="m11.9 11 6.5-6.5.3-1.1 2.1-1.1.9.9-1.1 2.1-1.1.3L13 12.1M6.6 15.1l2.3 2.3" />
      <circle cx="10.8" cy="13.2" r="1.65" />
    </svg>
  )
}
// 沉浸时页头折叠。停止录音跟随仍在显示的曲名、进度，给演奏控制留出独立位置。
function RecordingProgress({ children }: { children: ReactNode }) {
  const [target, attach] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    attach(document.querySelector<HTMLElement>('main.workspace .reading .tracker'))
  }, [])
  return target ? createPortal(<div className="desktop-recording">{children}</div>, target) : null
}

export default function DesktopTools({
  piano,
  hidden,
  openLibrary,
}: {
  piano: Piano
  hidden: boolean
  openLibrary: () => void
}) {
  const [open, setOpen] = useState(false)
  const [guitar, setGuitar] = useState(false)
  const take = useTake(piano, guitar, hidden)
  const { song, restored } = piano.selection
  const harmony = restored?.harmony ?? song.harmony
  const vocal = restored?.vocal ?? song.vocal
  const available = vocal && harmony?.length && vocal.totalSlots === harmony.length * 8
  const enabled = vocal && piano.selection.arrangement === 'vocal' && !!optionsFor(vocal)
  function close(apply: boolean) {
    setOpen(false)
    if (!apply) return
    // 结束原先暂停的预排，避免恢复时继续播放旧编配。只切换谱面，不自动开声。
    const mode = piano.session.mode
    if (mode !== 'idle' && mode !== 'complete') piano.controls.toggle(mode)
    piano.selection.changeBand(false)
  }
  return (
    <>
      <div className="desktop-bar">
        <Header
          hiddenForPlaying={hidden}
          pressedKeys={
            piano.session.mode === 'demo'
              ? []
              : piano.mapping
                  .filter(({ midi }) => piano.active.includes(midi))
                  .map(({ label }) => label)
          }
          volume={piano.volume}
          updateVolume={piano.updateVolume}
          openLibrary={() => {
            if (take.active) void take.stop().then(openLibrary)
            else openLibrary()
          }}
        />
        {!hidden && (
          <div className="desktop-tools" role="group" aria-label="演奏工具">
            {take.button}
            <Tooltip title="木吉他 · 扫弦与指弹">
              <Button
                aria-label="木吉他"
                type="text"
                icon={<GuitarMark />}
                onClick={() => {
                  piano.controls.openLibrary()
                  setGuitar(true)
                }}
              >
                木吉他
              </Button>
            </Tooltip>
            {!!available && (
              <Tooltip title="弹唱编配 · 分轨试听与辅助声部">
                <Button
                  type="text"
                  aria-label="弹唱编配"
                  disabled={take.active}
                  aria-pressed={!!enabled}
                  icon={<SlidersOutlined aria-hidden />}
                  onClick={() => {
                    piano.controls.openLibrary()
                    setOpen(true)
                  }}
                >
                  {enabled ? '编配已启用' : '弹唱编配'}
                </Button>
              </Tooltip>
            )}
          </div>
        )}
      </div>
      {take.dialog}
      {hidden && take.button && <RecordingProgress>{take.button}</RecordingProgress>}
      {guitar && (
        <Suspense fallback={null}>
          <Guitar
            stopRecording={take.stopButton}
            recorded={!!song.backing && piano.selection.bandEnabled}
            harmony={harmony}
            volume={piano.volume / 100}
            close={() => setGuitar(false)}
          />
        </Suspense>
      )}
      {open && Singing && vocal && harmony && (
        <Suspense fallback={null}>
          <Singing vocal={vocal} harmony={harmony} volume={piano.volume / 100} close={close} />
        </Suspense>
      )}
    </>
  )
}
