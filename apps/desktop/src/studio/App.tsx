import { useState, useSyncExternalStore, lazy, Suspense } from 'react'
import { Alert, Flex, Switch, Button, Popover, Tooltip } from 'antd'
import Octaves from '@/piano/keyboard/Octaves'
import TonePicker from '@/piano/tones/TonePicker'
import Header from '@/studio/Header'
import { QuestionCircleOutlined, ExpandOutlined, CompressOutlined } from '@ant-design/icons'
import LibraryDialog, { type View } from '../collection/library/LibraryDialog'
import { BandHelp, DynamicsTip } from '../help/PlayingTips'
import Keyboard from '@/piano/keyboard/Keyboard'
import { usePiano } from '@/piano/session/usePiano'
import MusicStand from '@/score/stand/MusicStand'
import { useImmersion } from '@/score/stand/useImmersion'
import { PreviewSettings } from '../collection/store/context'
const DesktopTools =
  import.meta.env.MODE === 'desktop'
    ? lazy(() => import('../../electron/renderer/studio/DesktopTools'))
    : undefined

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
  const immersion = useImmersion(piano.session.mode)
  const [view, setView] = useState<View>()
  const [wide, setWide] = useState(false)
  const [help, setHelp] = useState(false)
  const full = wide || (!piano.locked && !piano.target)
  const sizeLabel = wide ? '放大映射区琴键' : '展开全部 88 键'
  const openLibrary = (view: View) => {
    piano.controls.openLibrary()
    setView(view)
  }
  const [hints, setHints] = useState(true)
  const { automaticRange, recommendation } = piano
  return (
    <>
      {DesktopTools ? (
        <Suspense fallback={null}>
          <DesktopTools
            piano={piano}
            hidden={immersion.active}
            openLibrary={() => openLibrary('list')}
          />
        </Suspense>
      ) : (
        <Header
          hiddenForPlaying={immersion.active}
          pressedKeys={
            piano.session.mode === 'demo'
              ? []
              : piano.mapping
                  .filter(({ midi }) => piano.active.includes(midi))
                  .map(({ label }) => label)
          }
          volume={piano.volume}
          updateVolume={piano.updateVolume}
          openLibrary={() => openLibrary('list')}
        />
      )}
      <main className="workspace" data-immersive={immersion.active}>
        <PreviewSettings.Provider value={{ volume: piano.volume / 100, tone: piano.tone }}>
          <MusicStand
            selection={piano.selection}
            session={piano.session}
            controls={{ ...piano.controls, openLibrary, immersion }}
            hints={hints}
            browse={piano.browse}
            compact={shortPage}
          />
          {view && (
            <LibraryDialog
              current={piano.selection.song}
              initial={view}
              choose={piano.selection.choose}
              close={() => setView(undefined)}
            />
          )}
        </PreviewSettings.Provider>
        {piano.error && (
          <Alert
            type="error"
            showIcon
            title={
              import.meta.env.MODE === 'desktop'
                ? '音频输出中断，请检查扬声器或耳机，再轻触琴键重试。'
                : '暂时无法发声，请检查浏览器的声音权限，再轻触琴键试试。'
            }
          />
        )}
        {piano.pitchError && (
          <Alert
            type="warning"
            showIcon
            title="录音伴奏变调失败，当前只播放主旋律。恢复原调和原八度可听到伴奏。"
          />
        )}
        <section className="instrument" aria-label="演奏键盘">
          <Flex align="center" justify="space-between" className="rail">
            <div className="instruments">
              <TonePicker
                tone={piano.tone}
                onChange={piano.changeTone}
                recommendation={recommendation}
                applyRecommendation={piano.applyRecommendation}
                register={piano.register}
                bounds={piano.bounds}
                changeRegister={piano.changeRegister}
                locked={piano.pitchLocked}
              />
              <div className="dynamics">
                <label htmlFor="auto-dynamics">自动力度</label>
                <Popover
                  placement="top"
                  open={help}
                  onOpenChange={setHelp}
                  classNames={{ root: 'playing-tip', container: 'tip-panel' }}
                  content={<DynamicsTip enabled={piano.autoDynamics} />}
                >
                  <Button
                    type="text"
                    icon={<QuestionCircleOutlined />}
                    aria-label="自动力度说明"
                    aria-expanded={help}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setHelp(false)
                    }}
                  />
                </Popover>
                <Switch
                  id="auto-dynamics"
                  checked={piano.autoDynamics}
                  onChange={piano.setAutoDynamics}
                />
              </div>
              {piano.selection.song.vocal && (
                <div className="band-switch">
                  <label htmlFor="band">乐队伴奏</label>
                  <BandHelp
                    enabled={piano.selection.bandEnabled}
                    recorded={!!piano.selection.song.backing}
                    instrumental={piano.selection.song.solo.instrumental}
                  />
                  <Switch
                    id="band"
                    checked={piano.selection.bandEnabled}
                    onChange={piano.selection.changeBand}
                  />
                </div>
              )}
            </div>
            <div className="keyboard-options">
              <Octaves
                mapping={piano.mapping}
                shift={piano.shift}
                melody={automaticRange ? recommendation?.melody : undefined}
                register={piano.register}
                bounds={piano.bounds}
                locked={piano.pitchLocked}
              />
              <div className="hints">
                {!split && (piano.locked || piano.target) && (
                  <Tooltip title={sizeLabel}>
                    <Button
                      aria-label={sizeLabel}
                      type="text"
                      icon={wide ? <CompressOutlined /> : <ExpandOutlined />}
                      onClick={() => setWide(!wide)}
                    />
                  </Tooltip>
                )}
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
            </div>
          </Flex>
          <div className="case">
            <Keyboard
              active={piano.active}
              mapping={piano.mapping}
              split={split}
              compact={compact}
              full={full}
              next={piano.upcoming?.octave === piano.octave ? piano.upcoming.key.midi : undefined}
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
