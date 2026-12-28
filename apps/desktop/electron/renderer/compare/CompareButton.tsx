import { lazy, Suspense, useState } from 'react'
import { SwapOutlined } from '@ant-design/icons'
import { Button } from 'antd'
import type { Song } from '../../../src/library/catalog'

const Dialog = import.meta.env.MODE === 'desktop' ? lazy(() => import('./Dialog')) : undefined

export default function CompareButton({ current, stop }: { current: Song; stop: () => void }) {
  const [active, setActive] = useState(false)
  return (
    <>
      <span>曲库只保存在本机，请保留原文件。</span>
      <Button
        icon={<SwapOutlined aria-hidden />}
        style={{ marginInlineStart: 'auto' }}
        onClick={() => {
          stop()
          setActive(true)
        }}
      >
        钢琴对照
      </Button>
      {active && Dialog && (
        <Suspense fallback={null}>
          <Dialog current={current} close={() => setActive(false)} />
        </Suspense>
      )}
    </>
  )
}
