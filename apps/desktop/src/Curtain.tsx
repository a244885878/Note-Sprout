import { Fragment, useEffect, useState } from 'react'
import './curtain.css'

// 两侧共用一幅幕布。中段先被拉走，下摆稍晚跟上。
const closed = 'M-52 -52 H721 C721 310 721 485 721 565 Q721 755 721 952 H-52 Z'
const gathered = 'M-52 -52 H721 C675 310 516 485 519 565 Q525 755 651 952 H-52 Z'
const pleats = [0, 0.11, 0.195, 0.326, 0.44, 0.509, 0.645, 0.731, 0.862, 0.947, 1]

function Velvet() {
  return (
    <svg viewBox="0 0 1440 900" preserveAspectRatio="none">
      <defs>
        <linearGradient id="velvet" gradientUnits="userSpaceOnUse" x2="722">
          {pleats.slice(1).map((end, index) => {
            const start = pleats[index]!
            const width = end - start
            return (
              <Fragment key={end}>
                <stop offset={start} stopColor="#b66341" />
                <stop offset={start + width * 0.16} stopColor="#df8758" />
                <stop offset={start + width * 0.51} stopColor="#ffc083" />
                <stop offset={start + width * 0.7} stopColor="#f6a86c" />
                <stop offset={start + width * 0.91} stopColor="#c97149" />
                <stop offset={end} stopColor="#b66341" />
              </Fragment>
            )
          })}
        </linearGradient>
        <radialGradient id="footlight" cx="99%" cy="35%" r="90%">
          <stop stopColor="#ffecbc" stopOpacity=".27" />
          <stop offset=".48" stopColor="#ffcc88" stopOpacity="0" />
          <stop offset="1" stopColor="#823c2a" stopOpacity=".34" />
        </radialGradient>
        <path id="drape" d={closed}>
          <animate
            attributeName="d"
            values={closed + ';' + closed + ';' + gathered}
            keyTimes="0;0.26;1"
            keySplines="0 0 1 1;0.4 0 0.24 1"
            calcMode="spline"
            dur="1850ms"
            fill="freeze"
          />
        </path>
        <clipPath id="hem">
          <use href="#drape" />
        </clipPath>
        <g id="panel" clipPath="url(#hem)">
          <path fill="url(#velvet)" d="M-8 -8H728V908H-8Z" />
          <use href="#drape" fill="none" stroke="#984429" strokeWidth="90" opacity=".32" />
          <use href="#drape" fill="none" stroke="#e38557" strokeWidth="62" opacity=".45" />
          <path fill="url(#footlight)" d="M-8 -8H728V908H-8Z" />
          <path stroke="#ffe6b0" strokeOpacity=".68" strokeWidth="3" d="M0 861H720M0 870H720" />
          <use href="#drape" fill="none" stroke="#8b412a" strokeWidth="26" opacity=".52" />
          <use href="#drape" fill="none" stroke="#ffda95" strokeWidth="15" />
          <use href="#drape" fill="none" stroke="#bf6237" strokeWidth="11" />
        </g>
        <g id="wing">
          <use href="#drape" stroke="#663421" strokeOpacity=".14" strokeWidth="24" />
          <use href="#drape" stroke="#663421" strokeOpacity=".26" strokeWidth="10" />
          <use href="#panel" />
          <use href="#drape" fill="none" stroke="#fff0c9" strokeWidth="3" />
        </g>
      </defs>
      <use className="draw-curtain" href="#wing" />
      <g transform="translate(1440 0) scale(-1 1)">
        <use className="draw-curtain" href="#wing" />
      </g>
    </svg>
  )
}

export default function Curtain() {
  const [visible, setVisible] = useState(
    () => !document.hidden && !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
  useEffect(() => {
    if (!visible) return
    const finish = () => setVisible(false)
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const events = ['pointerdown', 'keydown', 'wheel', 'pagehide', 'visibilitychange']
    // 首次操作照常交给琴键或控件，退出装饰动画不吞掉输入。
    events.forEach((name) => window.addEventListener(name, finish, true))
    motion.addEventListener('change', finish)
    const timer = window.setTimeout(finish, 3100)
    return () => {
      events.forEach((name) => window.removeEventListener(name, finish, true))
      motion.removeEventListener('change', finish)
      window.clearTimeout(timer)
    }
  }, [visible])
  if (!visible) return null
  return (
    <div
      className="overture"
      aria-hidden="true"
      onAnimationEnd={(event) => {
        if (event.target === event.currentTarget) setVisible(false)
      }}
    >
      <Velvet />
      <div className="curtain-seal" />
    </div>
  )
}
