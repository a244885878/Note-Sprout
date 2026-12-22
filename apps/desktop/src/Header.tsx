import { useRef, useState } from 'react'
import { MutedOutlined, QuestionCircleOutlined, SoundOutlined } from '@ant-design/icons'
import { Button, Popover, Slider, Switch } from 'antd'
import { DynamicsTip, PlayingTip } from './help/PlayingTips'
import logo from '@/assets/sprout.svg'

type Tip = 'dynamics' | 'playing'

interface Props {
  pressedKeys: string[]
  autoDynamics: boolean
  setAutoDynamics: (enabled: boolean) => void
  volume: number
  updateVolume: (volume: number) => void
}

export default function Header({
  pressedKeys,
  volume,
  updateVolume,
  autoDynamics,
  setAutoDynamics,
}: Props) {
  const lastVolume = useRef(65)
  const [tip, setTip] = useState<Tip | null>(null)

  function tipProps(name: Tip) {
    return {
      classNames: { root: 'playing-tip', container: 'tip-panel' },
      open: tip === name,
      onOpenChange: (open: boolean) => {
        // 从一个提示移到另一个时，前者延迟触发的关闭不能收起后者。
        if (open) setTip(name)
        else setTip((current) => (current === name ? null : current))
      },
    }
  }

  return (
    <header>
      <div className="workspace masthead">
        <h1>
          <img width="32" height="34" src={logo} alt="" />
          音芽 <span>NoteSprout</span>
        </h1>
        <div className="controls">
          <div className="dynamics">
            <label htmlFor="auto-dynamics">自动力度</label>
            <Popover
              placement="bottom"
              trigger={['hover', 'click']}
              {...tipProps('dynamics')}
              content={<DynamicsTip enabled={autoDynamics} />}
            >
              <Button
                type="text"
                icon={<QuestionCircleOutlined />}
                aria-label="自动力度说明"
                aria-expanded={tip === 'dynamics'}
              />
            </Popover>
            <Switch
              id="auto-dynamics"
              aria-label="自动力度"
              checked={autoDynamics}
              onChange={setAutoDynamics}
            />
          </div>
          <div className="volume">
            <Button
              type="text"
              aria-label={volume ? '静音' : '恢复音量'}
              icon={volume ? <SoundOutlined /> : <MutedOutlined />}
              onClick={() => {
                if (volume) lastVolume.current = volume
                updateVolume(volume ? 0 : lastVolume.current)
              }}
            />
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
            placement="bottomRight"
            {...tipProps('playing')}
            content={<PlayingTip pressedKeys={pressedKeys} />}
          >
            <Button
              type="text"
              icon={<QuestionCircleOutlined />}
              aria-label="弹奏说明"
              aria-expanded={tip === 'playing'}
            >
              弹奏说明
            </Button>
          </Popover>
        </div>
      </div>
    </header>
  )
}
