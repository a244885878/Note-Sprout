#pragma once

#include <algorithm>
#include <array>
#include <cstdint>

namespace pluck {
// 续播只传递振动状态，系数仍由相同的乐器和触弦力度确定。
struct State {
    double last = 0, prior = 0;
};
struct History {
    std::array<State, 3> modes{};
    double prev = 0, prev2 = 0;
};

// 二阶谐振器。弦桥输入驱动琴体，拨片触发簧片的自由衰减。
// 系数与初态只在起音时计算，渲染每帧不分配内存。
struct Mode {
    double a = 0, b = 0, gain = 0;
    void body(unsigned rate, double hz, double lifetime, double level);
    void tine(State &state, unsigned rate, double hz, double lifetime, double level, double offset);
    double step(State &state, double input) const {
        const double y = a * state.last - b * state.prior + gain * input;
        state.prior = state.last;
        state.last = y;
        return y;
    }
};
struct Voice {
    int kind = 0;
    std::uint64_t limit = 0, transient = 0;
    double tailFade = 1;
    double recovery = 0, position = 0, step = 0;
    std::array<Mode, 3> modes{};
    History history{};
    void tuneBody(unsigned rate, double touch);
    void begin(int type, unsigned rate, double pitch, double velocity, double offset, double strength,
               double &level, double &fade, double support);
    float sound(float dry) {
        const double excitation = dry - history.prev2;
        history.prev2 = history.prev;
        history.prev = dry;
        double sample = dry;
        for (unsigned i = 0; i < modes.size(); ++i)
            sample += modes[i].step(history.modes[i], excitation);
        if (!recovery)
            return static_cast<float>(sample);
        const auto t = std::clamp(position, 0., 1.);
        position += step;
        return static_cast<float>(sample * (1 + recovery * t * t * (3 - 2 * t)));
    }
};
} // namespace pluck
