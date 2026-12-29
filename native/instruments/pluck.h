#pragma once

#include <algorithm>
#include <array>
#include <cstdint>

namespace pluck {
// 二阶谐振器。弦桥输入驱动琴体，拨片触发簧片的自由衰减。
// 系数与初态只在起音时计算，渲染每帧不分配内存。
struct Mode {
    double a = 0, b = 0, gain = 0, last = 0, prior = 0;
    void body(unsigned rate, double hz, double lifetime, double level);
    void tine(unsigned rate, double hz, double lifetime, double level, double offset);
    double step(double input) {
        const double y = a * last - b * prior + gain * input;
        prior = last;
        last = y;
        return y;
    }
};
struct Voice {
    int kind = 0;
    std::uint64_t limit = 0, transient = 0;
    double tailFade = 1;
    double recovery = 0, position = 0, step = 0;
    std::array<Mode, 3> modes{};
    double prev = 0, prev2 = 0;
    void begin(int type, unsigned rate, double pitch, double velocity, double offset, double strength,
               double &level, double &fade, double support);
    float sound(float dry) {
        const double excitation = dry - prev2;
        prev2 = prev;
        prev = dry;
        const double sample =
            dry + modes[0].step(excitation) + modes[1].step(excitation) + modes[2].step(excitation);
        if (!recovery)
            return static_cast<float>(sample);
        const auto t = std::clamp(position, 0., 1.);
        position += step;
        return static_cast<float>(sample * (1 + recovery * t * t * (3 - 2 * t)));
    }
};
} // namespace pluck
