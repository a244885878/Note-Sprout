import { lazy, Suspense, useState } from 'react'
import { Button } from 'antd'
import { SlidersOutlined } from '@ant-design/icons'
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
      {!hidden && vocal && !!harmony?.length && (
        <div className="desktop-tools">
          <Button
            type="text"
            aria-label="弹唱编配"
            icon={<SlidersOutlined aria-hidden />}
            onClick={() => {
              piano.controls.openLibrary()
              setOpen(true)
            }}
          >
            弹唱编配
          </Button>
        </div>
      )}
      {open && Singing && vocal && harmony && (
        <Suspense fallback={null}>
          <Singing
            vocal={vocal}
            harmony={harmony}
            volume={piano.volume / 100}
            close={() => setOpen(false)}
          />
        </Suspense>
      )}
    </>
  )
}
