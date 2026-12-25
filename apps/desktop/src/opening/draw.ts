import {
  beats,
  ease,
  mix,
  notePose,
  pop,
  progress,
  rebound,
  staffHeight,
  type Stage,
} from './motion'

type Pen = CanvasRenderingContext2D
const { PI, sin, cos, exp } = Math
const turn = 2 * PI

function oval(c: Pen, x: number, y: number, rx: number, ry: number, color: string, angle = 0) {
  c.beginPath()
  c.ellipse(x, y, rx, ry, angle, 0, turn)
  c.fillStyle = color
  c.fill()
}

const spark = new Path2D(
  'M0 -1C.14 -.25 .22 -.13 1 0C.25 .13 .17 .27 0 1C-.17 .27 -.25 .14 -1 0C-.25 -.12 -.13 -.33 0 -1Z',
)
function star(c: Pen, x: number, y: number, radius: number, angle: number) {
  c.save()
  c.translate(x, y)
  c.rotate(angle)
  c.scale(radius, radius * 1.25)
  c.fillStyle = '#efb341'
  c.fill(spark)
  c.restore()
}

const petal = new Path2D('M-26 0Q-8 -26 26 0Q2 21 -26 0Z')
const vein = new Path2D('M-26 0Q-2 -2 26 0Q4 20 -26 0Z')
function breeze(c: Pen, stage: Stage, t: number) {
  c.save()
  const opacity = 1 - ease(t, 1.45, 1.82)
  // 固定每粒花粉的相位，刷新和掉帧都不会让它随机闪烁。
  for (let i = 0; i < 38; i++) {
    const x = (((i * 557) % 1440) * stage.span) / 1440 - 21 * t
    const y = ((i * 263) % 900) + 23 * sin(1.7 * t + i)
    if (Math.abs(x - stage.span / 2) < 177 && y > 198 && y < 612) continue
    c.globalAlpha = opacity * (0.45 + 0.36 * sin(3 * t + i))
    if (i % 7 === 2) star(c, x, y, 6, 0.12 * sin(5 * t + i))
    else oval(c, x, y, 2.6, 2.6, i % 2 ? '#e7be5e' : '#94b872')
  }
  c.globalAlpha = 0.76 * opacity
  for (const [x, y, angle, size, speed, phase] of [
    [1199, 191, 2.4, 44, 83, 2],
    [565, 137, 2.32, 28, 32, 3],
    [1340, 477, 2.72, 36, 54, 1],
    [480, 616, 0.5, 25, 46, 4],
  ] as const) {
    const u = t + phase * 0.54
    c.save()
    c.translate(
      ((x - 73 * t + sin(4 * u) * 19) * stage.span) / 1440,
      y + t * speed + 13 * cos(3 * u),
    )
    c.rotate(angle + 0.88 * sin(3.4 * u))
    c.scale(size / 52, (size / 52) * (0.35 + 0.65 * Math.abs(sin(4 * u))))
    c.fillStyle = '#c6da65'
    c.fill(petal)
    c.fillStyle = '#91ba5e'
    c.fill(vein)
    c.restore()
  }
  c.restore()
}

// 符头的每次落点也是谱线的波源。落地先压弯谱线，再向两侧传开。
function staff(c: Pen, stage: Stage, t: number) {
  const align = ease(t, 1.45, 1.95)
  const fade = stage.staff ? ease(t, 1.76, 2.045) : ease(t, 1.55, 1.83)
  const gap = ease(t, 0.795, 1.08) * (1 - ease(t, 1.38, 1.74))
  const left = mix(-24, stage.staff?.left ?? 0, align)
  const right = mix(stage.span + 24, stage.staff?.right ?? stage.span, align)
  for (let line = -2; line <= 2; line++) {
    const target = stage.staff ? stage.staff.middle + line * stage.staff.spacing : 434 + line * 19
    const gradient = c.createLinearGradient(0, 0, stage.span, 0)
    for (let i = 0; i <= 24; i++) {
      const x = i * 60
      const shade = (0.65 - 0.22 * cos(x * 0.009 - line * 0.23)) * (0.83 - 0.14 * Math.abs(line))
      const center = exp(-1.48 * ((x - 716) / 198) ** 2)
      const opacity = (1 - fade) * mix(shade * (1 - 0.965 * gap * center), 0.78, align)
      gradient.addColorStop(i / 24, 'rgba(77,137,112,' + opacity + ')')
    }
    c.strokeStyle = gradient
    c.lineWidth = mix(2.46 - 0.2 * Math.abs(line), 1.14, align)
    c.beginPath()
    for (let i = 0; i <= 160; i++) {
      const x = mix(left, right, i / 160)
      const scoreX = x / stage.stride
      let y = staffHeight(scoreX, t, line)
      for (const beat of beats) {
        const age = t - beat.time - Math.abs(line) * 0.009
        if (age < 0) break
        const distance = Math.abs(x - beat.x * stage.stride)
        const wave = distance - 700 * age
        const dent = rebound(age) * exp(-0.5 * (distance / (67 + 118 * age)) ** 2)
        const ripple =
          sin(wave * 0.022) *
          exp(-0.5 * (wave / 76) ** 2) *
          17 *
          (1 - exp(-age * 24)) *
          exp(-age * 3.5)
        y += (dent + ripple) * (1 - 0.2 * Math.abs(line))
      }
      c.lineTo(x, mix(y, target, align))
    }
    c.stroke()
  }
}

function landing(c: Pen, stage: Stage, t: number) {
  for (const beat of beats) {
    const u = progress(t, beat.time, beat.time + 0.51)
    if (u === 0 || u === 1) continue
    const x = beat.x * stage.stride
    const y = staffHeight(beat.x, beat.time)
    const spread = 1 - (1 - u) ** 3
    c.save()
    c.globalAlpha = (1 - ease(u, 0.37, 1)) * ease(u, 0, 0.1)
    for (const radius of [1, 0.78]) {
      const size = (22 + 96 * spread) * radius
      c.beginPath()
      c.ellipse(x, y + 12 * (1 - spread), size, size * 0.116, 0, 0, turn)
      c.lineWidth = 2.2 * (1 - u)
      c.strokeStyle = radius === 1 ? '#91b259' : '#ffd76a'
      c.stroke()
    }
    for (let i = 0; i < 14; i++) {
      const a = PI + 0.12 + (PI * 0.91 * i) / 13
      const dx = (94 + 33 * cos(29 * i)) * cos(a) * spread
      const dy = (91 + 26 * sin(42 * i)) * sin(a) * spread + 57 * u * u
      if (i % 4 === 0) star(c, x + dx, y + dy, 7.5 * (1 - 0.37 * u), u * 0.92)
      else
        oval(
          c,
          x + dx,
          y + dy,
          2.4 + sin(i),
          4.1 + 2 * cos(i * 0.27),
          i % 2 ? '#8fc069' : '#f8bf42',
          a + PI / 2 + u,
        )
    }
    c.restore()
  }
}

// 按时间回采轨迹，低帧率下也保留相同的尾迹长度。
function trail(c: Pen, stage: Stage, t: number) {
  const flying = t > 1.48
  const alpha = flying
    ? ease(t, 1.495, 1.578) * (1 - ease(t, 1.716, 1.93))
    : 1 - ease(t, 0.809, 0.997)
  if (!alpha) return
  c.save()
  const samples = Array.from({ length: 25 }, (_, i) =>
    notePose(stage, Math.max(flying ? 1.5 : -0.2, t - 0.137 * (1 - i / 24))),
  )
  const colors = ['#ffd568a1', '#a0c76490', '#78bea45e']
  c.globalAlpha = alpha
  colors.forEach((color, j) => {
    c.fillStyle = color
    c.beginPath()
    for (let i = 0; i < 50; i++) {
      const k = i < 25 ? i : 49 - i
      const { x, y } = samples[k]!
      const arc = sin((k * PI) / 24)
      const thickness = (j === 0 ? 4.2 : 1.6) * (i < 25 ? -1 : 1)
      c.lineTo(x + 9 * arc, y + arc * (14 * j - 15 + thickness) + 9 * cos((k * PI) / 24))
    }
    c.fill()
  })
  samples.forEach(({ x, y }, i) => {
    if (i % 2) return
    c.globalAlpha = (alpha * i) / 24
    const a = x + 10 * sin(i * 2.08 + t * 17),
      b = y + 22 * cos(i * 1.23 + t * 10)
    if (i % 6 === 0) star(c, a, b, 5, t * 0.7)
    else oval(c, a, b, 3, 3, i % 4 ? '#f8bf42' : '#87bc5d')
  })
  c.restore()
}

// 和 sprout.svg 共用 44 × 48 的坐标，分别绕两片叶子的根部展开。
const rightLeaf = new Path2D('M23 21C22 10 29 3 42 2c0 12-5 18-16 19l10-13c-7 6-10 11-13 15')
const leftLeaf = new Path2D('M22 25Q4 24 2 9Q19 9 22 24l-13-10z')
function note(c: Pen, stage: Stage, t: number) {
  const { x, y, angle, scale, stretch, flight } = notePose(stage, t)
  const tint = 1 - ease(t, 1.575, 2.03)
  const top = mix(10.3, 15 + 2.1 * tint, ease(t, 0.784, 1.004))
  c.save()
  c.translate(x, y)
  c.rotate(angle)
  c.scale(scale / stretch ** 0.68, scale * stretch)
  c.translate(-15.5, -38.5)
  const body = new Path2D('M22 ' + top + 'h4V37c0 8-15 14-20 6-4-8 8-15 16-11z')
  c.fillStyle = '#427359'
  c.fill(body)
  if (t < 0.976) {
    const flag = 1 - ease(t, 0.804, 0.976)
    c.save()
    c.translate(24, top)
    c.scale(0.2 + 0.8 * flag, flag)
    c.fill(new Path2D('M-2 0L2 0C4 7 18 8 11 ' + (27 + 1.9 * sin(t * 22)) + 'C10 20 9 14 -2 11Z'))
    c.restore()
  }
  c.globalAlpha = tint
  const green = c.createLinearGradient(22, 13, 16, 46)
  green.addColorStop(0, '#376e57')
  green.addColorStop(0.5, '#44825e')
  green.addColorStop(1, '#2b664f')
  c.fillStyle = green
  c.fill(body)
  c.lineCap = 'round'
  c.lineWidth = 1.2
  c.strokeStyle = '#87bb80'
  c.stroke(new Path2D('M8 39Q10 34.9 15 34.4'))
  oval(c, 17.54, 34.08, 0.67, 0.67, '#bad79a')
  for (const right of [true, false]) {
    const open = right ? pop(progress(t, 0.819, 1.184), 1.42) : pop(progress(t, 0.89, 1.227), 1.64)
    if (open <= 0) continue
    const leaf = right ? rightLeaf : leftLeaf
    const sway =
      0.052 * sin(t * 21) * ease(t, 1, 1.14) * tint + (right ? -0.14 : 0.18) * sin(PI * flight)
    const px = right ? 24 : 22,
      py = right ? 21 : 24
    c.save()
    c.translate(px, py)
    c.rotate((right ? 1.76 : -0.96) * (1 - open) + sway)
    c.scale(0.1 + 0.9 * open, 0.1 + 0.9 * open)
    c.translate(-px, -py)
    c.globalAlpha = 1
    c.fillStyle = right ? '#71a579' : '#acca6a'
    c.fill(leaf)
    c.globalAlpha = tint
    const wash = right
      ? c.createLinearGradient(22, 22, 43, 1)
      : c.createLinearGradient(2, 7, 22, 24)
    wash.addColorStop(0, right ? '#4f945c' : '#d4db5a')
    wash.addColorStop(1, right ? '#a1c953' : '#85b65b')
    c.fillStyle = wash
    c.fill(leaf)
    c.strokeStyle = '#f5ffc078'
    c.stroke(new Path2D(right ? 'M26.5 13Q29.7 7 36 5.6' : 'M6 12Q13 11.6 16.7 16.4'))
    c.restore()
  }
  c.restore()
}

function glints(c: Pen, stage: Stage, t: number) {
  const { x, y, scale } = stage.target
  const mid = stage.span / 2
  for (const [cx, cy, start, size] of [
    [mid - 125, 344, 0.97, 13],
    [mid + 105, 253, 1.048, 16],
    [mid + 137, 323, 1.12, 8],
    [mid + 64, 392, 1.14, 10],
    [mid - 105, 365, 1.05, 5.5],
    [mid - 59, 262, 1.105, 5.2],
    [mid + 94, 230, 1.138, 5.6],
    [x + 34 * scale, y - 32 * scale, 2.025, 7 * scale],
    [x - 21 * scale, y - 7 * scale, 2.076, 5 * scale],
  ] as const) {
    const u = progress(t, start, start + (start > 2 ? 0.32 : 0.49))
    if (u > 0 && u < 1) star(c, cx, cy - u * 11, size * sin(PI * u) ** 0.64, -0.26 + 0.51 * u)
  }
}

export function draw(c: Pen, stage: Stage, t: number) {
  c.clearRect(0, -stage.top / stage.unit, stage.span, stage.height / stage.unit)
  if (t < 1.82) breeze(c, stage, t)
  if (t < 2.045) staff(c, stage, t)
  landing(c, stage, t)
  trail(c, stage, t)
  note(c, stage, t)
  glints(c, stage, t)
}
