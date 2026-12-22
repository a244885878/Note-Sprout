import { useRef, type ComponentRef } from 'react'
import { CheckOutlined, DownOutlined } from '@ant-design/icons'
import { Button, Dropdown } from 'antd'
import { toneLabels, type Tone } from './sound'

const paths = {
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
}: {
  tone: Tone
  onChange: (tone: Tone) => void
}) {
  const trigger = useRef<ComponentRef<typeof Button>>(null)
  return (
    <div className="tone">
      <span>音色</span>
      <Dropdown
        classNames={{ root: 'tempo-menu tone-menu' }}
        trigger={['click']}
        placement="bottomLeft"
        menu={{
          selectable: true,
          selectedKeys: [tone],
          onClick: () => trigger.current?.focus({ preventScroll: true }),
          items: (Object.keys(toneLabels) as Tone[]).map((value) => ({
            key: value,
            onClick: () => onChange(value),
            label: (
              <span className="instrument-choice">
                <InstrumentIcon tone={value} />
                {toneLabels[value]}
                {value === tone && <CheckOutlined />}
              </span>
            ),
          })),
        }}
      >
        <Button ref={trigger} aria-haspopup="menu" aria-label={'选择音色，当前' + toneLabels[tone]}>
          <InstrumentIcon tone={tone} />
          {toneLabels[tone]}
          <DownOutlined />
        </Button>
      </Dropdown>
    </div>
  )
}
