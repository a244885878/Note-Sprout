import { registerLabel, type Recommendation } from './recommendation'
import { useLayoutEffect, useRef, useState, type ComponentRef } from 'react'
import { CheckOutlined, DownOutlined } from '@ant-design/icons'
import { Button, Dropdown, Segmented, Tag } from 'antd'
import { toneFamilies, toneLabels, type Tone } from './timbres'
import './TonePicker.scss'

const paths: Record<Tone, string> = {
  erhu: 'M11 16 13 3l-2-1M9 5l7 1M9 8l6 1M5 16l4-2 5 2v5l-4 1-5-2zM5 16l5 2 4-2m-4 2v4M3 11l18 4M3 11l1 2 17 2',
  guzheng: 'M2 7Q12 4 22 6v11Q12 15 2 19ZM2 9q10-3 20-1M2 16q10-3 20-1M6 8v7m4-6v6m4-8v6m4-4v5',
  dizi: 'M2 8h20v4H2zM5 8v4m14-4v4M8 10h.1m2.5 0h.1m2 0h.1m2 0h.1m2 0h.1M5 12v4m0 0-2 4h4z',
  epiano: 'M2 6h20v10H2zM2 9h20M6 10v3m4-3v3m5-3v3m3-3v3M7 16l-2 4m12-4 2 4',
  organ: 'M2 20V8h4v12zm4 0V5h4v15zm4 0V2h4v18zm4 0V5h4v15zm4 0V8h4v12zM3 16h18',
  bass: 'M9 10c-5 6-7 3-7 7a5 5 0 0 0 9 3c1-2 2-3 5-4-4 0-3-3-2-4l8-8-2-2-9 9q-2 1-2-1ZM6 15l3 3m0-5 2 2M17 3l1 1m-3 1 1 1',
  harp: 'M4 3c8 0 8 7 16 3l-5 15h-3L4 3ZM9 5v9m4-7v13m3-13v10m-6 4h8',
  flute: 'M3 18 18 3l3 3L6 21l-3-3ZM16 5l3 3M7 16l.2.2M9 14l.2.2M11 12l.2.2M13 10l.2.2',
  clarinet: 'M6 14 16 4l4 4L10 18l-2 4-6-6 4-2ZM17 5l4-3 1 1-3 4M6 14l4 4m-1-7 2 2m1-5 2 2',
  saxophone:
    'M5 2h4c3 0 4 2 4 5v9a2 2 0 0 0 4 0l-2-6h7l-1 6a6 6 0 1 1-12 0V7a3 3 0 0 0-3-3H3M8 9h3m-3 3h3m-3 3h3',
  trumpet: 'M2 10h12q4 0 7-4v12q-3-4-7-4H7a2 2 0 1 1 0-4M3 8v4m4-5v10m3-10v10m3-10v10m-6 0h6',
  horn: 'M4 3c-1 4 1 6 5 6h5c8 0 8 12 0 12H9C1 21 1 9 9 9m1-4c5 4 7 1 10-2l2 9c-4-2-6-2-8-2M9 12a3 3 0 1 0 0 6h4a3 3 0 1 0 0-6H9Zm2 0v6',
  trombone: 'M2 8h11c4 0 7-1 9-4v11c-2-3-5-4-9-4H5a3 3 0 0 0 0 6h10a2 2 0 0 0 0-4H8m0-5v9m-6-11v4',
  marimba: 'M2 7v13h4V7zM10 9v9h4V9zM18 11v5h4v-5zM6 13h4m4 0h4M9 2l7 5m2-5-6 4',
  vibraphone: 'M2 5h20v5H2zM7 5v5m5-5v5m5-5v5M4 10v10h3V10m3 0v8h3v-8m3 0v6h3v-6M3 2l3 2m14-2-3 2',

  piano: 'M3 4h18v16H3zM9 4v16m6-16v16M8 5v8h2V5m4 0v8h2V5',
  box: 'M2 12h20v8H2zM3 12V7l18-4v5l-18 4m3 8v1m12-1v1m-7-5h2',
  acoustic:
    'M13 9C10 5 7 7 7 10c-7 0-6 9-1 11s8-1 8-5c3 0 5-4 1-6M12 11l7-7 2 2-7 7M18 5l2-3 2 2-2 3M6 15l3 3M10 12a1.5 1.5 0 1 0 2 2 1.5 1.5 0 0 0-2-2',
  electric:
    'M12 10 20 2l2 2-8 8c-1 2 2 3 4 2-2 4-6 2-7 6-2 4-9 0-9-4 0-3 4-3 6-9 1 3 2 4 4 3ZM7 15l3 3m0-6 3 3',
  violin: 'M7 6C4 4 2 7 5 10q3 2 0 4c-6 7 10 9 7 1q-3-3 0-6c3-3 0-5-4-3M8 2v15M6 16h4M20 2l-5 20',
  cello: 'M9 6C6 4 4 6 6 10q2 2-1 4c-6 7 13 7 7 0q-3-2-1-4c3-4 1-5-2-4M9 1v21m-3-7h6M20 2l-4 19',
}
function InstrumentIcon({ tone }: { tone: Tone }) {
  return (
    <svg
      aria-hidden="true"
      width="21"
      height="21"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[tone]} />
    </svg>
  )
}

export default function TonePicker({
  tone,
  onChange,
  recommendation,
  register = 0,
  bounds,
  changeRegister,
  applyRecommendation,
  locked,
}: {
  tone: Tone
  recommendation?: Recommendation
  register?: number
  bounds?: number[]
  changeRegister?: (next: number) => void
  applyRecommendation?: () => void
  locked?: boolean
  onChange: (tone: Tone) => void
}) {
  const [open, setOpen] = useState(false)
  const [space, setSpace] = useState<number>()
  const trigger = useRef<ComponentRef<typeof Button>>(null)
  useLayoutEffect(() => {
    if (!open) return
    const measure = () => {
      const rect = trigger.current?.getBoundingClientRect()
      if (rect) setSpace(Math.max(rect.top, window.innerHeight - rect.bottom) - 18)
    }
    measure()
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure)
    return () => {
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure)
    }
  }, [open])
  return (
    <div className="tone">
      <Dropdown
        classNames={{ root: 'tempo-menu tone-menu' }}
        trigger={['click']}
        placement="topLeft"
        align={{ overflow: { shiftX: true, adjustY: true } }}
        autoFocus
        open={open}
        onOpenChange={setOpen}
        popupRender={(menu) =>
          recommendation ? (
            <div className="recommended-tone" style={{ maxHeight: space }}>
              <div className="tone-note">
                <div>
                  <strong>
                    <span>自动推荐</span>
                    {recommendation.label}
                  </strong>
                  <p>
                    {recommendation.reason}常用音域 <span>{recommendation.melody}</span>。
                    箭头调八度，− 和 ＋ 调半音。超出琴面的音会自动移回最近的八度。
                  </p>
                </div>
                <Button
                  size="small"
                  disabled={locked}
                  onClick={() => {
                    applyRecommendation?.()
                    setOpen(false)
                    trigger.current?.focus({ preventScroll: true })
                  }}
                >
                  {locked ? '停止后可用' : '采用推荐'}
                </Button>
              </div>
              <div className="tone-register">
                <span>{locked ? '停止后可换音域' : '演奏音域（八度）'}</span>
                <Segmented
                  aria-label="演奏音域"
                  disabled={locked}
                  value={register}
                  onChange={changeRegister}
                  options={(bounds ?? [0]).map((value) => ({
                    value,
                    label: (
                      <span aria-label={registerLabel(value)}>
                        <span className="register-label">{registerLabel(value)}</span>
                        <span className="register-compact">
                          {value === 0 ? '原音高' : value > 0 ? '+' + value : value}
                        </span>
                      </span>
                    ),
                  }))}
                />
              </div>
              {menu}
            </div>
          ) : (
            menu
          )
        }
        menu={{
          style: recommendation ? undefined : { maxHeight: space },
          selectable: true,
          selectedKeys: [tone],
          onClick: () => {
            setOpen(false)
            trigger.current?.focus({ preventScroll: true })
          },
          'aria-label': '乐器音色',
          items: toneFamilies.map(({ label, tones }) => ({
            type: 'group' as const,
            key: label,
            label,
            children: tones.map((value) => ({
              key: value,
              onClick: () => onChange(value),
              label: (
                <span className="instrument-choice">
                  <InstrumentIcon tone={value} />
                  <span>{toneLabels[value]}</span>
                  {value === recommendation?.tone && (
                    <Tag variant="filled" className="tone-recommended">
                      推荐
                    </Tag>
                  )}
                  {value === tone && <CheckOutlined aria-hidden="true" />}
                </span>
              ),
            })),
          })),
        }}
      >
        <Button
          ref={trigger}
          type="text"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={'选择音色，当前' + toneLabels[tone]}
          aria-description={recommendation?.tone === tone ? '推荐音色' : undefined}
        >
          <InstrumentIcon tone={tone} />
          <span className="tone-label">
            {toneLabels[tone]}
            {recommendation?.tone === tone && <small>推荐音色</small>}
          </span>
          <DownOutlined />
        </Button>
      </Dropdown>
    </div>
  )
}
