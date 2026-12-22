import { LeftOutlined, RightOutlined } from '@ant-design/icons'
import { Button, Space, Tooltip } from 'antd'
import { type keyboardMap, minOctave, maxOctave } from '@notesprout/music-theory'

interface Props {
  mapping: ReturnType<typeof keyboardMap>
  octave: number
  locked: boolean
  shift: (direction: number) => void
}

export default function Octaves({ mapping, octave, locked, shift }: Props) {
  return (
    <div className="octaves">
      <span>{locked ? '自动音区' : '键盘音区'}</span>
      <Space.Compact>
        <Button
          aria-label="降八度"
          title="降八度（1）"
          icon={<LeftOutlined />}
          disabled={locked || octave <= minOctave}
          onClick={() => shift(-1)}
        />
        <Tooltip title={locked ? '随旋律自动换区，无需手动切换' : '恢复默认音区（4）'}>
          <Button
            aria-label="恢复默认音区"
            className="range"
            onClick={() => shift(0)}
            disabled={locked}
          >
            {mapping[0]!.note} – {mapping.at(-1)!.note}
          </Button>
        </Tooltip>
        <Button
          aria-label="升八度"
          title="升八度（8）"
          icon={<RightOutlined />}
          disabled={locked || octave >= maxOctave}
          onClick={() => shift(1)}
        />
      </Space.Compact>
    </div>
  )
}
