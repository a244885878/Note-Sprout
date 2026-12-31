import { useLayoutEffect, useRef, useState } from 'react'
import { draw } from './draw'
import { measure, sceneTime, type Stage } from './motion'
import './Opening.scss'

const reducedMotion = '(prefers-reduced-motion: reduce)'

export default function Opening() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [visible, setVisible] = useState(
    () => !document.hidden && !window.matchMedia(reducedMotion).matches,
  )

  useLayoutEffect(() => {
    const element = canvas.current
    if (!element) return
    const context = element.getContext('2d')
    const controller = new AbortController()
    const finish = () => setVisible(false)
    // 捕获阶段只移除装饰，第一次点击、按键或滚动继续交给演奏室。
    const options = { signal: controller.signal, capture: true, passive: true }
    for (const name of ['pointerdown', 'keydown', 'wheel', 'pagehide'])
      window.addEventListener(name, finish, options)
    document.addEventListener('visibilitychange', finish, options)
    window.matchMedia(reducedMotion).addEventListener('change', finish, options)

    const start = performance.now()
    let frame = 0
    let stage: Stage | undefined
    let flying = false
    const observer = new ResizeObserver(() => {
      stage = undefined
    })
    observer.observe(element)

    const render = (now: number) => {
      const time = sceneTime(Math.max(0, now - start) / 1000)
      if (!context || time >= 2.4) return finish()
      // 起飞前再取一次字体和谱面排好后的坐标，避免每帧触发布局。
      if (!stage || (!flying && time >= 1.37)) {
        flying = time >= 1.37
        stage = measure(element)
        const { width, height, unit, top } = stage
        // 限制高分屏的整屏画布开销，旋转时重新匹配尺寸。
        const density = Math.min(window.devicePixelRatio, 2, 2560 / Math.max(width, height))
        const w = Math.round(width * density)
        const h = Math.round(height * density)
        if (element.width !== w) element.width = w
        if (element.height !== h) element.height = h
        context.setTransform(unit * density, 0, 0, unit * density, 0, top * density)
      }
      draw(context, stage, time)
      frame = requestAnimationFrame(render)
    }
    frame = requestAnimationFrame(render)
    const fallback = window.setTimeout(finish, 3100)
    return () => {
      controller.abort()
      observer.disconnect()
      cancelAnimationFrame(frame)
      window.clearTimeout(fallback)
    }
  }, [visible])

  if (!visible) return null
  return (
    <div className="bloom" aria-hidden="true">
      <div className="bloom-garden">
        <i className="bloom-clover" />
        <i className="bloom-branch" />
        <i className="bloom-daisies" />
      </div>
      <canvas ref={canvas} />
      <div className="bloom-name">
        <span>音</span>
        <span>芽</span>
        <span>NoteSprout</span>
      </div>
    </div>
  )
}
