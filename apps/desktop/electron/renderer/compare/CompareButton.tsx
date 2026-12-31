import { lazy, Suspense, useState } from 'react'
import { AudioOutlined, SwapOutlined } from '@ant-design/icons'
import { Button } from 'antd'
import type { Song } from '../../../src/library/catalog/catalog'

const Dialog = import.meta.env.MODE === 'desktop' ? lazy(() => import('./Dialog')) : undefined
const Review =
  import.meta.env.MODE === 'desktop' ? lazy(() => import('../vocals/Dialog')) : undefined

export default function CompareButton({ current, stop }: { current: Song; stop: () => void }) {
  const [active, setActive] = useState(false)
  const [review, setReview] = useState(false)
  return (
    <>
      <span>曲库仅存本机，请保留原文件。</span>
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
      <Button
        icon={<AudioOutlined aria-hidden />}
        onClick={() => {
          stop()
          setReview(true)
        }}
      >
        人声复核
      </Button>
      {review && Review && (
        <Suspense fallback={null}>
          <Review current={current} close={() => setReview(false)} />
        </Suspense>
      )}
      {active && Dialog && (
        <Suspense fallback={null}>
          <Dialog current={current} close={() => setActive(false)} />
        </Suspense>
      )}
    </>
  )
}
