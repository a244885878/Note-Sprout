#version 300 es
// 画幅右侧按原画坐标铺设网格。花盆、木框和书本不随风移动。
uniform float time;
uniform vec2 cells;
const vec2 size = vec2(872.0, 724.0);
out vec2 uv;
out float light;

void main() {
  vec2 cell = vec2(gl_VertexID / 2, gl_InstanceID + gl_VertexID % 2);
  vec2 origin = vec2(2172.0 - size.x, 0.0);
  vec2 p = cell / cells * size + origin;
  uv = p / vec2(2172.0, 724.0);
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
  } else {
    // 顶端固定，风沿纱帘向下传播，褶皱受光和下摆的抬升同步变化。
    float edge = 1826.0 + 0.30 * p.y;
    float fabric = smoothstep(edge - 40.0, edge + 24.0, p.x)
                 * smoothstep(0.0, 500.0, p.y) * (1.0 - smoothstep(620.0, 718.0, p.y));
    float wave = time * 1.68 - p.y * 0.006;
    float fold = (p.x - edge) * 0.036 + 0.84 * sin(wave);
    float lift = 0.55 + 0.30 * sin(wave) - 0.15 * gust;
    float freeEdge = 1.0 - smoothstep(2095.0, 2172.0, p.x);
    pos.x -= fabric * freeEdge * (34.0 * lift + 4.0 * sin(fold + wave));
    pos.y -= fabric * (23.0 * lift + 7.0 * cos(fold - wave));
    pos.z = fabric * freeEdge * (55.0 * lift + 12.0 * sin(fold));
    light += fabric * (0.075 * cos(fold + wave) - 0.04 + 0.05 * gust);
  }
  vec2 projected = (pos.xy - origin) / size * 2.0 - 1.0;
  gl_Position = vec4(projected.x, -projected.y, 0.0, 1.0 - pos.z / 1750.0);
}
