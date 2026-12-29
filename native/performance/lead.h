#pragma once
#include "audio.h"
#include <algorithm>
#include <array>

namespace lead {
// 每 100 ms 一个点，时间由录音本身决定。超过 1.6 秒不再增加补偿。
struct Response {
    static constexpr int last = 16;
    std::array<float, last + 1> level{}, masked{};
    void measure(const int16_t *samples, int frames, int channels);
};

// 只有默认的乐队示范主奏会带包络。音符仍按谱面准时起落，制音在交界两侧平滑展开。
struct Envelope {
    const Response *source = nullptr;
    double position = 0, step = 0;
    uint64_t tail = 0, span = 0;
    float soft = 0, support = 0, remaining = 1;
    void begin(const Response &response, ns_contour shape, unsigned rate, double phase, double advance);
    float next(uint64_t now, uint64_t end) {
        const int i = static_cast<int>(position);
        const auto point = [&](int n) {
            return source->level[n] + support * (source->masked[n] - source->level[n]);
        };
        float gain = point(i);
        if (i < Response::last)
            gain += static_cast<float>(position - i) * (point(i + 1) - gain);
        if (i == 0)
            gain *= 1 - soft * static_cast<float>((1 - position) * (1 - position));
        position = std::min<double>(Response::last, position + step);
        if (now + span > end) {
            const float ratio = static_cast<float>(end - now) / span;
            remaining = std::min(remaining, ratio * ratio * (3 - 2 * ratio));
        }
        return gain * remaining;
    }
};
} // namespace lead
