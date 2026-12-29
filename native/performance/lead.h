#pragma once
#include "audio.h"
#include <algorithm>
#include <array>
#include <cmath>

namespace lead {
// 每 100 ms 一个点，时间由录音本身决定。超过 1.6 秒不再增加补偿。
struct Response {
    static constexpr int last = 16;
    std::array<float, last + 1> level{}, masked{}, held{};
    double heldPeak = 0;
    int onset = 0;
    float strikeLift = 0;
    void measure(const int16_t *samples, int frames, int channels, int loop);
};

// 只有默认的乐队示范主奏会带包络。音符仍按谱面准时起落，制音在交界两侧平滑展开。
struct Envelope {
    const Response *source = nullptr;
    double position = 0, step = 0;
    uint64_t tail = 0, span = 0;
    float soft = 0, support = 0, remaining = 1;
    void begin(const Response &response, ns_contour shape, unsigned rate, double phase, double advance);
    uint64_t age = 0, attack = 0;
    float endChange = 0;
    double progress = 0, increment = 0;
    void connect(const Response &response, ns_line line, unsigned rate, double phase, double advance,
                 uint64_t offset, uint64_t length);
    // 变速只改变剩余强弱曲线的斜率，当前振幅和起音进度保持不变。
    void retime(uint64_t length) {
        if (attack)
            increment = (1 - progress) / std::max<uint64_t>(1, length);
    }
    static float ease(float x) {
        return x * x * (3 - 2 * x);
    }
    float next(uint64_t now, uint64_t end) {
        const int i = static_cast<int>(position);
        const auto point = [&](int n) {
            if (attack)
                return source->held[n];
            return source->level[n] + support * (source->masked[n] - source->level[n]);
        };
        float gain = point(i);
        if (i < Response::last)
            gain += static_cast<float>(position - i) * (point(i + 1) - gain);
        if (i == 0) {
            gain *= 1 - soft * static_cast<float>((1 - position) * (1 - position));
            // 保留开头 8 ms 的金属瞬态，基音站稳前补足慢起的簧片。按录音位置计算，跳转不重触发。
            if (source->strikeLift > 0 && position > .08 && position < .56) {
                const auto mix = std::min({1., (position - .08) / .12, (.56 - position) / .22});
                gain *= 1 + source->strikeLift * ease(static_cast<float>(mix));
            }
        }
        position = std::min<double>(Response::last, position + step);
        if (now + span > end) {
            const float ratio = static_cast<float>(end - now) / span;
            remaining = std::min(remaining, ease(ratio));
        }
        if (!attack)
            return gain * remaining;

        // 单声部内按功率交接，短暂重叠不叠加出两份满幅琴声。渐弱只读原谱的大致走向。
        const float opening = age >= attack ? 1.f : ease(static_cast<float>(age) / attack);
        const float contour = ease(std::clamp((static_cast<float>(progress) - .23f) / .7f, 0.f, 1.f));
        progress = std::min(1., progress + increment);
        ++age;
        return gain * std::sqrt(opening * remaining) * (1 + endChange * contour);
    }
};
} // namespace lead
