import { useState, useSyncExternalStore } from 'react'
import { Alert, Flex, Switch, Button } from 'antd'
import Octaves from '@/piano/Octaves'
import TonePicker from '@/piano/TonePicker'
import Header from '@/Header'
import { BandHelp } from './help/PlayingTips'
import Keyboard from '@/piano/Keyboard'
import { usePiano } from '@/piano/usePiano'
import MusicStand from '@/score/MusicStand'
import { PreviewVolume } from './collection/context'

const compactScreen = window.matchMedia('(max-width: 1100px)')
const narrowScore = window.matchMedia(
  '(max-width: 959px), (max-width: 1100px) and (orientation: portrait)',
)
function subscribe(resize: () => void) {
  const screens = [compactScreen, narrowScore]
  screens.forEach((screen) => screen.addEventListener('change', resize))
  return () => screens.forEach((screen) => screen.removeEventListener('change', resize))
}

export default function App() {
  const compact = useSyncExternalStore(subscribe, () => compactScreen.matches)
  const shortPage = useSyncExternalStore(subscribe, () => narrowScore.matches)
  const [preference, setPreference] = useState<boolean>()
  const split = preference ?? compact
  const piano = usePiano()
  const [hints, setHints] = useState(true)
  return (
    <>
      <Header
        pressedKeys={
          piano.session.mode === 'demo'
            ? []
            : piano.mapping
                .filter(({ midi }) => piano.active.includes(midi))
                .map(({ label }) => label)
        }
        volume={piano.volume}
        updateVolume={piano.updateVolume}
        autoDynamics={piano.autoDynamics}
        setAutoDynamics={piano.setAutoDynamics}
      />
      <main className="workspace">
        <PreviewVolume.Provider value={piano.volume / 100}>
          <MusicStand
            selection={piano.selection}
            session={piano.session}
            controls={piano.controls}
            hints={hints}
            browse={piano.browse}
            compact={shortPage}
          />
        </PreviewVolume.Provider>
        {piano.backingStatus && <Alert type="info" showIcon title={piano.backingStatus} />}
        {piano.error && (
          <Alert
            type="error"
            showIcon
            title="暂时无法发声，请检查浏览器的声音权限，再轻触琴键试试。"
          />
        )}
        <section className="instrument" aria-label="演奏键盘">
          <Flex align="center" justify="space-between" className="rail">
            <div className="instruments">
              <TonePicker tone={piano.tone} onChange={piano.changeTone} />
              {piano.selection.song.harmony && (
                <div className="band-switch">
                  <label htmlFor="band">乐队伴奏</label>
                  <BandHelp
                    enabled={piano.selection.bandEnabled}
                    recorded={!!piano.selection.song.backing}
                  />
                  <Switch
                    id="band"
                    checked={piano.selection.bandEnabled}
                    onChange={piano.selection.changeBand}
                  />
                </div>
              )}
            </div>
            <Octaves
              mapping={piano.mapping}
              shift={piano.shift}
              octave={piano.octave}
              locked={piano.locked}
            />
            <div className="hints">
              <Button
                type="text"
                className="split"
                aria-label={split ? '切换单排' : '切换双排'}
                onClick={() => setPreference(!split)}
                icon={
                  <svg
                    viewBox="0 0 20 16"
                    width="18"
                    height="16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    aria-hidden="true"
                  >
                    {split ? (
                      <rect x="1" y="2" width="18" height="12" rx="1" />
                    ) : (
                      <>
                        <rect x="1" y="1" width="18" height="5" rx="1" />
                        <rect x="1" y="10" width="18" height="5" rx="1" />
                      </>
                    )}
                  </svg>
                }
              >
                {split ? '单排' : '双排'}
              </Button>
              <label htmlFor="hint-toggle">键位提示</label>
              <Switch id="hint-toggle" checked={hints} onChange={setHints} />
            </div>
          </Flex>
          <div className="case">
            <Keyboard
              active={piano.active}
              mapping={piano.mapping}
              split={split}
              target={piano.target?.midi}
              input={piano.input}
              hints={hints}
            />
          </div>
        </section>
      </main>
    </>
  )
}
