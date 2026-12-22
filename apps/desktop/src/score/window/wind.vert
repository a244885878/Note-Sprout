#version 300 es
// 窗台和帘子分两次绘制。用原画坐标描述帘边，避免风把书角、窗框也拉弯。
uniform float time;
uniform vec2 cells;
uniform bool curtain;
const vec2 size = vec2(872.0, 724.0);
const vec2 origin = vec2(1300.0, 0.0);
out vec2 uv;
out float light;
out float coverage;

// 自上而下每 40 个像素取一个布边控制点。
float border(float y) {
  const float x[16] = float[16](1833.,1842.,1852.,1865.,1876.,1892.,1906.,1917.,
                                1924.,1926.,1934.,1949.,1965.,1982.,1997.,2014.);
  int i = int(y / 40.);
  return mix(x[i], x[i + 1], fract(y / 40.));
}
float hem(float x) {
  return 568. + 28. * smoothstep(1998.,2060.,x) - 2. * smoothstep(2060.,2099.,x)
         + 49. * smoothstep(2108.,2141.,x) + 9. * smoothstep(2141.,2172.,x);
}

void silk(vec2 st) {
  float s = st.y;
  float corner = mix(2000.,2172.,st.x);
  float drop = 568. * s;
  vec2 p = vec2(mix(border(drop),2172.,st.x), drop + (hem(corner) - 568.) * s*s*s);
  uv = p / vec2(2172.,724.);
  coverage = smoothstep(0., 2.8, min((p.x - border(drop)), (1. - s) * 568.));
  // 风由开窗一侧吹入。上方悬挂点不动，风压先推起帘腹，重力让帘脚稍迟回落。
  float t = time - 0.84 * s - 0.46 * st.x;
  float breeze = 0.5 + 0.29 * sin(t * 1.28) + 0.14 * sin(t * 0.52 + 1.4)
                      + 0.07 * sin(t * 2.11 + 0.7);
  float freeSide = 1. - smoothstep(0.32, 1., st.x);
  float loose = s*s*(2. - s) * freeSide;
  float billow = sin(3.14159*s) * s;
  float pleat = 8.2 * st.x - 0.74 * s + 0.27 * sin(t*1.9 - s);
  float angle = (0.018 + 0.135*breeze + 0.018*cos(pleat)) * (1. + billow);
  float depth = drop * sin(angle) * loose;
  float lift = drop * (1. - cos(angle)) * loose;
  float sway = loose * (2. + 22.*breeze + 2.2*sin(pleat - t*1.6));
  // 沿布面弯曲的弧长投影，光线只随褶面朝向小幅变化。
  vec2 q = p - vec2(sway, lift);
  float w = 1. - depth / 2700.;
  vec2 focus = vec2(2100.,410.);
  q = focus + (q - focus) / w;
  light = 1. + loose * (0.019 * sin(pleat) * sin(t*1.47 - s) + 0.023*(breeze - 0.5));
  vec2 ndc = (q - origin) / size * 2. - 1.;
  gl_Position = vec4(ndc.x*w, -ndc.y*w, 0., w);
}

void main() {
  vec2 cell = vec2(gl_VertexID / 2, gl_InstanceID + gl_VertexID % 2);
  if (curtain) {
    silk(cell / cells);
    return;
  }
  coverage = 1.;
  vec2 p = cell / cells * size + origin;
  uv = p / vec2(2172.,724.);
  // 帘脚抬起时，露出原画中紧邻下摆的静止窗台。
  if (p.x > 1960.) {
    float gap = p.y - hem(p.x);
    uv.y += 24. * smoothstep(1960.,1995.,p.x)
            * (1. - smoothstep(6.,105.,gap)) * smoothstep(-70.,-17.,gap) / 724.;
  }
  vec3 pos = vec3(p, 0.0);
  float gust = 0.62 * sin(time * 1.28) + 0.28 * sin(time * 2.11 + 0.7) + 0.10 * sin(time * 3.72);
  light = 1.0;

  if (p.x < 1800.0) {
    // 叶柄从盆口向上弯曲，左右两侧的叶片有不同的惯性和俯仰角。
    vec2 stem = p - vec2(1566.0, 444.0);
    float plant = smoothstep(1335.0, 1392.0, p.x) * (1.0 - smoothstep(1705.0, 1756.0, p.x))
                * smoothstep(174.0, 218.0, p.y) * (1.0 - smoothstep(414.0, 440.0, p.y));
    float side = smoothstep(-80.0, 65.0, stem.x);
    float bend = plant * (0.068 * gust + 0.026 * sin(time * 2.36 + side * 2.7) - 0.016);
    float tilt = plant * (0.21 * sin(time * 1.93 - side * 2.0) - 0.12 * gust);
    float y = stem.y * cos(tilt);
    pos.xy += vec2(stem.x * cos(bend) - y * sin(bend), stem.x * sin(bend) + y * cos(bend)) - stem;
    pos.z = -stem.y * sin(tilt);
    light += 0.24 * tilt;
  }
  vec2 projected = (pos.xy - origin) / size * 2.0 - 1.0;
  gl_Position = vec4(projected.x, -projected.y, 0.0, 1.0 - pos.z / 1750.0);
}
