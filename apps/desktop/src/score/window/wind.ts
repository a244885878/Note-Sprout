import vertex from './wind.vert?raw'

const fragment = `#version 300 es
precision highp float;
uniform sampler2D picture;
in vec2 uv;
in float light;
in float coverage;
out vec4 color;
void main() {
  color = vec4(texture(picture, uv).rgb * light, coverage);
}`

// 仅绘制窗边的前景。原画始终留在下方，浏览器不支持 WebGL 时仍有光影和飘叶。
export function wind(canvas: HTMLCanvasElement, image: HTMLImageElement) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false })
  if (!gl || gl.isContextLost() || gl.getParameter(gl.MAX_TEXTURE_SIZE) < image.naturalWidth) return
  const program = gl.createProgram()
  if (!program) return
  for (const [kind, code] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(kind)
    if (!shader) {
      gl.deleteProgram(program)
      return
    }
    gl.shaderSource(shader, code)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program)
    return
  }
  const texture = gl.createTexture()
  if (!texture) {
    gl.deleteProgram(program)
    return
  }
  gl.useProgram(program)
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
  const time = gl.getUniformLocation(program, 'time')
  const cells = gl.getUniformLocation(program, 'cells')
  const curtain = gl.getUniformLocation(program, 'curtain')
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
  const layer = (fabric: boolean, cols: number, rows: number) => {
    gl.uniform1i(curtain, Number(fabric))
    gl.uniform2f(cells, cols, rows)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (cols + 1) * 2, rows)
  }
  // 用原画坐标做动画，实际像素数随显示尺寸缩放，避免小窗口每帧绘制整张前景。
  let previous = -Infinity
  const paint = (now: number) => {
    gl.uniform1f(time, now / 1000)
    layer(false, 84, 68)
    layer(true, 36, 48)
    previous = now
  }
  const resize = () => {
    const width = Math.min(872, Math.max(1, Math.round(canvas.clientWidth * devicePixelRatio)))
    const height = Math.round((width * 724) / 872)
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
      gl.viewport(0, 0, width, height)
    }
    paint(performance.now())
  }
  const bounds = new ResizeObserver(resize)
  canvas.hidden = false
  resize()
  bounds.observe(canvas)
  const draw = (now: number) => {
    if (now - previous >= 1000 / 30 - 1) paint(now)
    frame = requestAnimationFrame(draw)
  }
  let frame = requestAnimationFrame(draw)
  return () => {
    bounds.disconnect()
    cancelAnimationFrame(frame)
    canvas.hidden = true
    gl.deleteTexture(texture)
    gl.deleteProgram(program)
  }
}
