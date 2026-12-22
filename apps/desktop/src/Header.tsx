import { useRef } from 'react'
import { MutedOutlined, QuestionCircleOutlined, SoundOutlined } from '@ant-design/icons'
import { Button, Popover, Slider } from 'antd'
import logo from '@/assets/sprout.svg'

interface Props {
  volume: number
  updateVolume: (volume: number) => void
}

export default function Header({ volume, updateVolume }: Props) {
  const lastVolume = useRef(65)
  return (
    <header>
      <div className="workspace masthead">
        <h1>
          <img width="32" height="34" src={logo} alt="" />
          音芽 <span>NoteSprout</span>
        </h1>
        <div className="controls">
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
            title="试试这几个键"
            content={
              <div className="help">
                <p>
                  依次按 Q、W、E 弹出 Do、Re、Mi。
                  <br />
                  同时按 Q、3、T 弹出 C 小三和弦。
                  <br />
                  鼠标和触屏可以弹全部 88 键。
                </p>
                <p>
                  自由弹奏时按 1 降八度、8 升八度，
                  <br />按 4 恢复默认音区。演奏时自动换区和翻页。
                </p>
                <p>
                  点谱上的音可查看弹法，从该音开始练。
                  <br />
                  点页码旁的「回到开头」可取消选点。
                  <br />
                  按住亮起的键，进度条走满时松手。
                  <br />
                  力度是建议，普通键盘无法测量按压深度。
                  <br />
                  点曲名下的「速度」，可以先用半速练习。
                  <br />
                  示范和演奏可暂停，点「继续」从原处接上。
                  <br />
                  正式演奏时，预备四拍后跟随谱面弹奏，
                  <br />
                  漏弹或弹错都不会中断。
                </p>
              </div>
            }
          >
            <Button type="text" icon={<QuestionCircleOutlined />} aria-label="弹奏说明">
              弹奏说明
            </Button>
          </Popover>
        </div>
      </div>
    </header>
  )
}
