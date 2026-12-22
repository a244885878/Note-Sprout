import { useState, useSyncExternalStore } from 'react'
import { Alert, Flex, Segmented, Switch, Button } from 'antd'
import Octaves from '@/piano/Octaves'
import Header from '@/Header'
import Keyboard from '@/piano/Keyboard'
import { usePiano } from '@/piano/usePiano'
import MusicStand from '@/score/MusicStand'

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
      <Header volume={piano.volume} updateVolume={piano.updateVolume} />
      <main className="workspace">
        <MusicStand
          session={piano.session}
          controls={piano.controls}
          hints={hints}
          browse={piano.browse}
          compact={shortPage}
        />
        {piano.error && (
          <Alert
            type="error"
            showIcon
            title="暂时无法发声，请检查浏览器的声音权限，再轻触琴键试试。"
          />
        )}
        <section className="instrument" aria-label="演奏键盘">
          <Flex align="center" justify="space-between" className="rail">
            <div className="tone">
              <span>音色</span>
              <Segmented<typeof piano.tone>
                aria-label="音色"
                value={piano.tone}
                options={[
                  {
                    label: '钢琴',
                    value: 'piano',
                    icon: (
                      <svg
                        viewBox="0 0 18 16"
                        width="18"
                        height="16"
                        fill="none"
                        aria-hidden="true"
                      >
                        <rect
                          x="1"
                          y="1"
                          width="16"
                          height="14"
                          rx="1.4"
                          stroke="currentColor"
                          strokeWidth="1.4"
                        />
                        <path d="M6.4 1v14m5.2 0V1" stroke="currentColor" />
                        <path d="M6.4 1v8m5.2 0V1" stroke="currentColor" strokeWidth="3" />
                      </svg>
                    ),
                  },
                  {
                    label: '八音盒',
                    value: 'box',
                    icon: (
                      <svg
                        viewBox="0 0 18 16"
                        width="18"
                        height="16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.4"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="M1.5 8.5h15V14h-15zM2 8.2V4l13-2.7v4.5zM5 14v1m8-1v1M8 11h2" />
                      </svg>
                    ),
                  },
                ]}
                onChange={piano.changeTone}
              />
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
