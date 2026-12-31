import { memo, useEffect, useRef } from 'react'
import artwork from '@/assets/windowsill.jpg'
import { wind } from './wind'
import './WindowScene.scss'

function WindowScene() {
  const foreground = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = foreground.current!
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const image = new Image()
    let stop: (() => void) | undefined
    let visible = false
    const update = () => {
      if (!visible || document.hidden || reduced.matches) {
        stop?.()
        stop = undefined
      } else if (image.complete && image.naturalWidth && !stop) {
        stop = wind(canvas, image)
      }
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting
      update()
    })
    observer.observe(canvas.parentElement!)
    reduced.addEventListener('change', update)
    document.addEventListener('visibilitychange', update)
    const lost = (event: Event) => {
      event.preventDefault()
      stop?.()
      stop = undefined
    }
    canvas.addEventListener('webglcontextlost', lost)
    canvas.addEventListener('webglcontextrestored', update)
    image.onload = update
    image.src = artwork
    return () => {
      observer.disconnect()
      image.onload = null
      reduced.removeEventListener('change', update)
      document.removeEventListener('visibilitychange', update)
      canvas.removeEventListener('webglcontextlost', lost)
      canvas.removeEventListener('webglcontextrestored', update)
      stop?.()
    }
  }, [])

  return (
    <div className="window" aria-hidden="true">
      <div className="landscape">
        <canvas ref={foreground} hidden />
        <div className="sunlight" />
        <div className="sparkles">
          <i />
        </div>
      </div>
      <i className="leaf" />
      <i className="leaf" />
      <i className="leaf" />
    </div>
  )
}

export default memo(WindowScene)
