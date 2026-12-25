export function measure(canvas: HTMLCanvasElement) {
  const bounds = canvas.getBoundingClientRect()
  const logo = document.querySelector('.masthead h1 img')?.getBoundingClientRect()
  const score = document.querySelector('.score')?.getBoundingClientRect()
  const lines = document.querySelector('.signature .staff')?.getBoundingClientRect()
  const stage = layout(bounds, logo)
  const { unit, top } = stage
  return {
    ...stage,
    staff:
      lines && score
        ? {
            left: score.left / unit,
            right: score.right / unit,
            middle: (lines.top + lines.height / 2 - top) / unit,
            spacing: lines.height / 4 / unit,
          }
        : undefined,
  }
}

export type Stage = ReturnType<typeof measure>

// 复用预览的 900 高画幅。窄屏保留音符比例，只缩短横向跳跃距离。
export function layout(
  { width, height }: Pick<DOMRect, 'width' | 'height'>,
  logo?: Pick<DOMRect, 'width' | 'left' | 'top'>,
) {
  const unit = Math.min(height / 900, width / 660) || 1
  const top = height / 2 - 450 * unit
  const scale = (logo?.width || 32) / 44 / unit
  const span = width / unit
  return {
    width,
    height,
    unit,
    top,
    span,
    // 最后一次落点在画幅中心偏左 26，叶片展开后标志正好居中。
    stride: (span / 2 - 26) / beats[2].x,
    target: {
      x: (logo?.left ?? 16) / unit + 15.5 * scale,
      y: ((logo?.top ?? 16) - top) / unit + 38.5 * scale,
      scale,
    },
  }
}

export function mix(from: number, to: number, amount: number) {
  return from + (to - from) * amount
}

export function progress(time: number, start: number, end: number) {
  return Math.min(1, Math.max(0, (time - start) / (end - start)))
}

export function ease(time: number, start: number, end: number) {
  const u = progress(time, start, end)
  return u * u * (3 - 2 * u)
}

export function pop(t: number, overshoot = 1.5) {
  return 1 + (overshoot + 1) * (t - 1) ** 3 + overshoot * (t - 1) ** 2
}

function bezier(a: number, b: number, c: number, d: number, u: number) {
  const v = 1 - u
  return a * v ** 3 + 3 * b * u * v * v + 3 * c * u * u * v + d * u ** 3
}

// 时间以秒为单位。长叶后稍停，飞向页眉前恢复原速。
export function sceneTime(seconds: number) {
  return seconds - progress(seconds, 1.2, 1.56) * 0.18
}

export const beats = [
  { time: 0.188, x: 293, height: 155 },
  { time: 0.553, x: 520, height: 94 },
  { time: 0.858, x: 694, height: 0 },
] as const

export function staffHeight(x: number, t: number, line = 0) {
  const wave =
    439 +
    37 * Math.sin(x * 0.0051 - 2 * t + 0.32 + line * 0.16) +
    23 * Math.cos(x * 0.008 + 1.79 * t + line * 0.28) +
    31 * line
  const settled = 434 + line * (29 + 7 * Math.sin(0.007 * x - 1.64 * t + line * 0.115))
  return mix(wave, settled, ease(t, 0.585, 0.862))
}

export function rebound(age: number) {
  return 36 * Math.sin(age * 30.8) * Math.exp(-age * 11.4)
}

export function notePose(stage: ReturnType<typeof layout>, t: number) {
  const [first, second, last] = beats
  const middle = last.x * stage.stride
  let x, y, angle
  let stretch = 1
  let scale = mix(2.96, 4.02, pop(progress(t, 0.794, 1.158), 1.36))
  const flight = 1 - (1 - progress(t, 1.507, 2.188)) ** 2.12

  if (t >= 1.37) {
    const dip = Math.sin(Math.PI * ease(t, 1.37, 1.507))
    const { target } = stage
    x = bezier(middle, middle * 0.92, middle * 0.27, target.x, flight) + dip * 10
    y = bezier(434, 132, mix(434, target.y, 0.95), target.y, flight) + dip * 10
    angle = -0.31 * Math.sin(Math.PI * flight) + 0.12 * dip
    scale = mix(4.02, target.scale, 1 - (1 - flight) ** 1.36)
    const snap = progress(t, 2.188, 2.4)
    stretch += 0.07 * Math.sin(snap * Math.PI * 3) * Math.exp(-snap * 3) - 0.115 * dip
  } else {
    if (t < first.time) {
      const u = (t - first.time) / 0.4
      x = first.x + u * 328
      y = staffHeight(first.x, first.time) + u * (1 + u) * 625
      angle = 0.37 + 0.65 * u
    } else if (t < last.time) {
      const hit = t < second.time ? first : second
      const next = t < second.time ? second : last
      const travel = progress(t, hit.time, next.time)
      const jump = progress(t, hit.time + 0.046, next.time)
      x = mix(hit.x, next.x, travel)
      y =
        mix(staffHeight(hit.x, hit.time), staffHeight(next.x, next.time), travel) -
        4 * jump * (1 - jump) * hit.height
      angle = 0.29 * Math.cos(2 * Math.PI * jump) - 0.06 - 0.18 * Math.sin(Math.PI * jump)
    } else {
      const age = t - last.time
      x = last.x + 5 * Math.sin(age * 15) * Math.exp(-age * 6)
      y = 434
      angle = 0.21 * Math.cos(age * 19) * Math.exp(-age * 7)
    }
    x *= stage.stride
    for (const beat of beats) {
      const age = t - beat.time
      if (age < 0) break
      y += rebound(age)
      stretch -= 0.26 * Math.exp(-age * 12.3) * Math.sin(age * 37)
    }
  }
  return { x, y, angle, scale, stretch, flight }
}
