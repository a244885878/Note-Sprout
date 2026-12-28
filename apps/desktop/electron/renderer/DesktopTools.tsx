import { lazy, Suspense, useState } from 'react'
import { Button } from 'antd'
import { SlidersOutlined } from '@ant-design/icons'
import { optionsFor } from './singing/live'
import Header from '../../src/Header'
import './desktop.css'
import type { usePiano } from '../../src/piano/usePiano'

export type Piano = ReturnType<typeof usePiano>
const Singing =
  import.meta.env.MODE === 'desktop' ? lazy(() => import('./singing/Dialog')) : undefined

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
        openLibrary={openLibrary}
      />
      {!hidden && !!available && (
        <div className="desktop-tools">
          <Button
            type="text"
            aria-label="弹唱编配"
            aria-pressed={!!enabled}
            icon={<SlidersOutlined aria-hidden />}
            onClick={() => {
              piano.controls.openLibrary()
              setOpen(true)
            }}
          >
            {enabled ? '编配已启用' : '弹唱编配'}
          </Button>
        </div>
      )}
      {open && Singing && vocal && harmony && (
        <Suspense fallback={null}>
          <Singing vocal={vocal} harmony={harmony} volume={piano.volume / 100} close={close} />
        </Suspense>
      )}
    </>
  )
}
