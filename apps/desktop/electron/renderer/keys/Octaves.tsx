import { lazy, Suspense, useState, type ComponentProps } from 'react'
import { LeftOutlined, RightOutlined } from '@ant-design/icons'
import { Button, Space, Tooltip } from 'antd'
import { controls, maxRange, minRange } from './mapping'
import type { Mapped } from './layout'
import type StandardOctaves from '../../../src/piano/keyboard/Octaves'
import './Octaves.scss'

const Settings = lazy(() => import('./Settings'))
export default function Octaves({
  mapping,
  shift,
  locked,
  melody,
}: ComponentProps<typeof StandardOctaves>) {
  const [show, setShow] = useState(false)
  const { layout, octave, guided, preview } = (mapping as Mapped).position
  const busy = locked || (guided && !preview)
  const actions = controls[layout]
  const name = layout === 'easy' ? '简易键盘' : '键盘映射'
  const subtitle = guided
    ? '自动换区'
    : layout === 'easy'
      ? 'Shift 黑键'
      : melody && '常用 ' + melody
  return (
    <div className="octaves desktop-octaves">
      <Space.Compact>
        <Tooltip title={'键盘降八度（' + actions.down + '）'}>
          <Button
            aria-label="键盘降八度"
            icon={<LeftOutlined />}
            disabled={guided || octave <= minRange}
            onClick={() => shift(-1)}
          />
        </Tooltip>
        <Tooltip title={busy ? '演奏时自动换区，结束后可设置键盘' : '更换键盘布局与检查按键'}>
          <Button
            aria-label="键盘映射"
            className="range"
            disabled={busy}
            onClick={() => setShow(true)}
          >
            <span className="mapped">{name}</span>
            <span className="range-values">
              {mapping[0]!.note} – {mapping.at(-1)!.note}
              {subtitle && <small>{subtitle}</small>}
            </span>
          </Button>
        </Tooltip>
        <Tooltip title={'键盘升八度（' + actions.up + '）'}>
          <Button
            aria-label="键盘升八度"
            icon={<RightOutlined />}
            disabled={guided || octave >= maxRange(layout)}
            onClick={() => shift(1)}
          />
        </Tooltip>
      </Space.Compact>
      {show && (
        <Suspense fallback={null}>
          <Settings close={() => setShow(false)} initial={layout} reset={() => shift(0)} />
        </Suspense>
      )}
    </div>
  )
}
