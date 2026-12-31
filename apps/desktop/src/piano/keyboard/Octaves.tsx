import { LeftOutlined, RightOutlined } from '@ant-design/icons'
import { Button, Space, Tooltip } from 'antd'
import type { keyboardMap } from '@notesprout/music-theory'
import { registerLabel } from '../tones/recommendation'

interface Props {
  mapping: ReturnType<typeof keyboardMap>
  register: number
  bounds: number[]
  locked: boolean
  melody?: string
  shift: (direction: number) => void
}

export default function Octaves({ mapping, register, bounds, locked, shift, melody }: Props) {
  return (
    <div className="octaves">
      <Space.Compact>
        <Tooltip title="全曲降八度（1）">
          <Button
            aria-label="降八度"
            icon={<LeftOutlined />}
            disabled={locked || !bounds.includes(register - 1)}
            onClick={() => shift(-1)}
          />
        </Tooltip>
        <Tooltip title={locked ? '随旋律自动换区，无需手动切换' : '恢复默认音区（4）'}>
          <Button
            aria-label="恢复默认音区"
            className="range"
            onClick={() => shift(0)}
            disabled={locked}
          >
            <span className="mapped">键盘映射</span>
            <span className="range-values">
              {mapping[0]!.note} – {mapping.at(-1)!.note}
              {register !== 0 ? (
                <small>{registerLabel(register)}</small>
              ) : (
                melody && <small>常用 {melody}</small>
              )}
            </span>
          </Button>
        </Tooltip>
        <Tooltip title="全曲升八度（8）">
          <Button
            aria-label="升八度"
            icon={<RightOutlined />}
            disabled={locked || !bounds.includes(register + 1)}
            onClick={() => shift(1)}
          />
        </Tooltip>
      </Space.Compact>
    </div>
  )
}
