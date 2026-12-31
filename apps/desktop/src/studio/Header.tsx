import { useEffect, useRef, useState } from 'react'
import {
  GithubOutlined,
  FullscreenOutlined,
  FullscreenExitOutlined,
  ReadOutlined,
  MutedOutlined,
  QuestionCircleOutlined,
  SoundOutlined,
} from '@ant-design/icons'
import { Button, Popover, Slider, Tooltip } from 'antd'
import { PlayingTip } from '../help/PlayingTips'
import logo from '@/assets/sprout.svg'

interface Props {
  hiddenForPlaying: boolean
  pressedKeys: string[]
  openLibrary: () => void
  volume: number
  updateVolume: (volume: number) => void
}

export default function Header({
  pressedKeys,
  volume,
  updateVolume,
  openLibrary,
  hiddenForPlaying,
}: Props) {
  const lastVolume = useRef(65)
  const [help, setHelp] = useState(false)
  const [full, setFull] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const sync = () => {
      setFull(!!document.fullscreenElement)
      setFailed(false)
    }
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])
  const screenLabel = full ? '退出全屏' : '全屏显示'
  const mute = volume ? '静音' : '恢复音量'

  return (
    <header inert={hiddenForPlaying}>
      <div className="workspace masthead">
        <h1>
          <img width="32" height="34" src={logo} alt="" />
          音芽 <span>NoteSprout</span>
        </h1>
        <Button
          type="text"
          className="library-button"
          aria-label="我的曲库"
          onClick={openLibrary}
          icon={<ReadOutlined />}
        >
          我的曲库
        </Button>
        <Tooltip title="作者的 GitHub · a244885878">
          <Button
            type="text"
            shape="circle"
            className="github-link"
            icon={<GithubOutlined />}
            href="https://github.com/a244885878"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="作者的 GitHub 主页（在新标签页打开）"
          />
        </Tooltip>
        <div className="controls">
          <div className="volume">
            <Tooltip title={mute}>
              <Button
                type="text"
                aria-label={mute}
                icon={volume ? <SoundOutlined /> : <MutedOutlined />}
                onClick={() => {
                  if (volume) lastVolume.current = volume
                  updateVolume(volume ? 0 : lastVolume.current)
                }}
              />
            </Tooltip>
            <Slider
              ariaLabelForHandle="音量"
              value={volume}
              onChange={updateVolume}
              tooltip={{ formatter: (n) => `${n}%` }}
            />
            <span className="level">{volume}%</span>
          </div>
          <Popover
            trigger="click"
            placement="bottom"
            classNames={{ root: 'playing-tip', container: 'tip-panel' }}
            open={help}
            onOpenChange={setHelp}
            content={<PlayingTip pressedKeys={pressedKeys} />}
          >
            <Button
              type="text"
              icon={<QuestionCircleOutlined />}
              aria-label="弹奏说明"
              aria-expanded={help}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setHelp(false)
              }}
            >
              弹奏说明
            </Button>
          </Popover>
          {document.fullscreenEnabled && (
            <Tooltip title={failed ? '浏览器未允许切换全屏，请重试' : screenLabel}>
              <Button
                type="text"
                className="screen"
                aria-label={screenLabel}
                icon={full ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
                onClick={() => {
                  const change = document.fullscreenElement
                    ? document.exitFullscreen()
                    : document.documentElement.requestFullscreen()
                  void change.catch(() => setFailed(true))
                }}
              />
            </Tooltip>
          )}
        </div>
      </div>
    </header>
  )
}
