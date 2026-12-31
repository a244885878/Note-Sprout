import { useRef, type ComponentRef } from 'react'
import {
  ReadOutlined,
  CaretRightFilled,
  CheckOutlined,
  CustomerServiceOutlined,
  DownOutlined,
  PauseOutlined,
  MinusOutlined,
  PlusOutlined,
  ShrinkOutlined,
} from '@ant-design/icons'
import { Button, Dropdown, Flex, Space, Segmented, Switch, Tooltip } from 'antd'
import { pianoKeys } from '@notesprout/music-theory'
import type { usePiano } from '@/piano/session/usePiano'
import type { View } from '../../collection/library/LibraryDialog'
import SongPicker from '../../library/picker/SongPicker'
import type { Arrangement } from '../../library/score/arrangement'
import { speeds, type Speed } from '@/piano/session/playback'
import type { Mode, Session } from '@/piano/session/session'
import type { useImmersion } from './useImmersion'

export type Selection = ReturnType<typeof usePiano>['selection']

const actions = [
  { mode: 'demo', name: '播放示范', stop: '停止示范', icon: <CustomerServiceOutlined /> },
  { mode: 'practice', name: '跟谱练习', stop: '结束练习', icon: <ReadOutlined /> },
  { mode: 'perform', name: '正式演奏', stop: '结束演奏', icon: <CaretRightFilled /> },
] as const
const tempoNames = { 0.5: '半速', 0.75: '慢速', 1: '原速', 1.25: '加速' }

function scoreLabel(song: Selection['song']) {
  if (song.preset === 'fingerstyle') return '吉他指弹'
  if (song.draft) return '简化练习谱'
  if (song.solo.instrumental) return song.backing ? '主奏分轨' : '器乐谱'
  return song.backing ? '人声分轨' : song.source === 'original' ? '独奏' : '旋律谱'
}

export interface Controls {
  tuning?: ReturnType<typeof usePiano>['controls']['tuning']
  immersion?: ReturnType<typeof useImmersion>
  unavailable?: boolean
  oldScore?: boolean
  reviewFallback?: boolean
  preparing?: boolean
  backingError?: boolean
  suggestion?: string
  openLibrary: (view: View) => void
  restart: (mode: Mode) => void
  speed: Speed
  changeSpeed: (rate: Speed) => void
  toggle: (mode: Mode) => void
  togglePause: () => void
}

function KeyControl({
  song,
  tuning,
  locked,
}: {
  song: Selection['song']
  tuning: NonNullable<Controls['tuning']>
  locked: boolean
}) {
  const { semitones, change, canLower, canRaise } = tuning
  const root = song.preset === 'fingerstyle' ? 67 : song.source === 'original' ? 60 : undefined
  const offset = semitones > 0 ? '+' + semitones : String(semitones)
  const label = root
    ? pianoKeys[root + semitones - 21]!.note.slice(0, -1) + ' 调'
    : semitones
      ? offset + ' 半音'
      : '原调'
  return (
    <Space.Compact className="song-key" role="group" aria-label="全曲移调">
      <Tooltip title="降半音">
        <Button
          type="text"
          aria-label="降半音"
          icon={<MinusOutlined />}
          disabled={locked || !canLower}
          onClick={() => change(semitones - 1)}
        />
      </Tooltip>
      <Tooltip title={semitones ? `已移调 ${offset} 半音，点击恢复原调` : '原调，左右各调一个半音'}>
        <Button
          type="text"
          aria-label="恢复原调"
          aria-description={label}
          aria-live="polite"
          disabled={locked}
          onClick={() => change(0)}
        >
          {label}
        </Button>
      </Tooltip>
      <Tooltip title="升半音">
        <Button
          type="text"
          aria-label="升半音"
          icon={<PlusOutlined />}
          disabled={locked || !canRaise}
          onClick={() => change(semitones + 1)}
        />
      </Tooltip>
    </Space.Compact>
  )
}

export function ImmersiveActions({ session, controls }: { session: Session; controls: Controls }) {
  if (session.mode === 'idle' || session.mode === 'complete') return null
  const { mode } = session
  const stop = actions.find((action) => action.mode === mode)!.stop
  const pause =
    mode === 'practice'
      ? ''
      : (session.paused ? '继续' : '暂停') + (mode === 'demo' ? '示范' : '演奏')
  return (
    <div role="group" aria-label="演奏控制" tabIndex={-1} className="immersive-actions">
      {mode !== 'practice' && (
        <Tooltip title={pause}>
          <Button
            type="text"
            aria-label={pause}
            icon={session.paused ? <CaretRightFilled /> : <PauseOutlined />}
            onClick={controls.togglePause}
          />
        </Tooltip>
      )}
      <Tooltip title={stop}>
        <Button
          type="text"
          aria-label={stop}
          icon={<span className="stop" aria-hidden="true" />}
          onClick={() => controls.toggle(mode)}
        />
      </Tooltip>
      <Tooltip title="退出沉浸模式（Esc），演奏继续">
        <Button
          type="text"
          aria-label="退出沉浸模式"
          aria-keyshortcuts="Escape"
          icon={<ShrinkOutlined />}
          onClick={controls.immersion?.exit}
        >
          退出沉浸
        </Button>
      </Tooltip>
    </div>
  )
}

export default function SongControls({
  session,
  controls,
  selection,
}: {
  selection: Selection
  session: Session
  controls: Controls
}) {
  const {
    song,
    arrangement,
    choose,
    score: { bpm },
  } = selection
  const tempoTrigger = useRef<ComponentRef<typeof Button>>(null)
  const { speed, changeSpeed, toggle, togglePause, immersion } = controls
  const playing = session.mode !== 'idle' && session.mode !== 'complete'
  const stopIcon = <span className="stop" aria-hidden="true" />
  return (
    <>
      <div className="song">
        <SongPicker song={song} choose={choose} manage={controls.openLibrary} />
        <div className="metadata">
          <span>{scoreLabel(song)}</span>
          <span>4/4 拍</span>
          <span className="bpm">
            <svg viewBox="0 0 24 24" width="16" height="19" fill="currentColor" aria-hidden="true">
              <path d="M14 17V2l6 5" stroke="currentColor" fill="none" strokeWidth="2.4" />
              <ellipse cx="10" cy="17" rx="5" ry="3.7" transform="rotate(-22 10 17)" />
            </svg>{' '}
            {bpm * speed} BPM
          </span>
          <Dropdown
            trigger={['click']}
            placement="bottomLeft"
            classNames={{ root: 'tempo-menu' }}
            menu={{
              selectable: true,
              selectedKeys: [String(speed)],
              onClick: () => tempoTrigger.current?.focus({ preventScroll: true }),
              items: speeds.map((rate) => ({
                key: String(rate),
                label: (
                  <span className="tempo-option">
                    <span>{tempoNames[rate]}</span>
                    <span>{rate}×</span>
                    {rate === speed && <CheckOutlined aria-hidden="true" />}
                  </span>
                ),
                onClick: () => changeSpeed(rate),
              })),
            }}
          >
            <Button
              type="text"
              ref={tempoTrigger}
              className="tempo"
              aria-label={`速度 ${speed} 倍`}
              aria-haspopup="menu"
            >
              <span>
                <span className="tempo-prefix">速度 </span>
                {speed}×
              </span>
              <DownOutlined />
            </Button>
          </Dropdown>
          {controls.tuning && (
            <KeyControl
              song={song}
              tuning={controls.tuning}
              locked={playing && session.mode !== 'demo'}
            />
          )}
          {song.vocal && (
            <Segmented<Arrangement>
              className="edition"
              aria-label="曲谱版本"
              value={arrangement}
              onChange={(value) => selection.changeBand(value === 'solo')}
              options={[
                { label: '主旋律', value: 'solo' },
                { label: '弹唱伴奏', value: 'vocal' },
              ]}
            />
          )}
          {session.mode === 'perform' && session.countIn > 0 && (
            <div className="count-in" aria-hidden="true" data-paused={!!session.paused}>
              <span>{session.paused ? '已暂停' : '预备'}</span>
              <strong key={session.countIn}>{session.countIn}</strong>
              <div>
                {[4, 3, 2, 1].map((n) => (
                  <i key={n} data-lit={n >= session.countIn} />
                ))}
              </div>
            </div>
          )}
        </div>
        <Flex className="actions">
          {actions.map(({ mode, name, stop, icon }) => {
            const selected = session.mode === mode
            if (selected && mode === 'practice')
              return (
                <Space.Compact key={mode} className="transport practicing">
                  <Tooltip title="从头练习">
                    <Button
                      type="primary"
                      icon={icon}
                      aria-label="跟谱练习，从头练习"
                      data-mode={mode}
                      onClick={() => {
                        immersion?.enter(mode)
                        controls.restart(mode)
                      }}
                    >
                      {name}
                    </Button>
                  </Tooltip>
                  <Tooltip title={stop}>
                    <Button
                      type="primary"
                      icon={stopIcon}
                      aria-label={stop}
                      onClick={() => toggle(mode)}
                    />
                  </Tooltip>
                </Space.Compact>
              )
            if (selected && (session.mode === 'demo' || session.mode === 'perform')) {
              const label = session.paused ? '继续' : '暂停'
              return (
                <Space.Compact key={mode} className="transport">
                  <Button
                    type="primary"
                    icon={session.paused ? <CaretRightFilled /> : <PauseOutlined />}
                    data-mode={mode}
                    aria-label={label + (mode === 'demo' ? '示范' : '演奏')}
                    onClick={togglePause}
                  >
                    {label}
                  </Button>
                  <Tooltip title={stop}>
                    <Button icon={stopIcon} aria-label={stop} onClick={() => toggle(mode)} />
                  </Tooltip>
                </Space.Compact>
              )
            }
            return (
              <Button
                key={mode}
                type={(playing ? selected : mode === 'practice') ? 'primary' : 'default'}
                className={mode}
                aria-disabled={controls.unavailable}
                aria-busy={controls.preparing}
                loading={controls.preparing}
                disabled={controls.backingError}
                icon={selected ? stopIcon : icon}
                aria-label={selected ? stop : name}
                data-mode={mode}
                onClick={() => {
                  if (!controls.unavailable && !selected) immersion?.enter(mode)
                  toggle(mode)
                }}
              >
                {selected ? stop : name}
              </Button>
            )
          })}
          {immersion && (
            <Tooltip title="开始示范、练习或演奏时只显示谱面和琴键，按 Esc 可退出">
              <div className="immersion-switch">
                <label htmlFor="immersive">沉浸模式</label>
                <Switch id="immersive" checked={immersion.enabled} onChange={immersion.change} />
              </div>
            </Tooltip>
          )}
        </Flex>
      </div>
    </>
  )
}
