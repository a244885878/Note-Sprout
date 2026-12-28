#include "pluck.h"
#include "../core/audio.h"
#include <algorithm>
#include <cmath>

namespace pluck {
static constexpr double tau = 6.283185307179586;

void Mode::body(unsigned rate, double hz, double lifetime, double level) {
    const auto r = std::exp(-1 / (rate * lifetime));
    a = 2 * r * std::cos(tau * hz / rate);
    b = r * r;
    gain = (1 - b) * .5 * level;
}

void Mode::tine(unsigned rate, double hz, double lifetime, double level, double offset) {
    // 高音区省略过高的分量。定位进入尾音时不重新激发金属起音。
    if (hz >= .45 * rate || offset > lifetime * 16)
        return;
    const auto r = std::exp(-1 / (rate * lifetime));
    const auto w = tau * hz / rate;
    a = 2 * r * std::cos(w);
    b = r * r;
    const auto phase = tau * hz * offset;
    const auto envelope = level * std::exp(-offset / lifetime);
    last = envelope * std::sin(phase - w) / r;
    prior = envelope * std::sin(phase - 2 * w) / b;
}

void Voice::begin(int type, unsigned rate, double pitch, double velocity, double offset,
                  double strength, double &level, double &fade) {
    kind = type;
    const auto touch = velocity / 127.;
    const auto height = std::clamp(std::log2(pitch / 110.), 0., 5.);
    double loss;
    if (type == NS_GUITAR) {
        // 让录音中的实际拨弦驱动低频箱体、面板和高频木质振动。
        modes[0].body(rate, 103, .041, .14);
        modes[1].body(rate, 196, .028, .09);
        modes[2].body(rate, 361, .016, .055 + .055 * touch);
        loss = .86 + .17 * height;
    } else {
        const auto attack = strength * (.45 + .55 * touch);
        modes[0].tine(rate, 2.76 * pitch, .105, attack * .104, offset);
        modes[1].tine(rate, 5.42 * pitch, .057, attack * .066, offset);
        modes[2].tine(rate, 8.85 * pitch, .031, attack * .037, offset);
        loss = 1.75 + .20 * height;
    }
    // 包络独立于采样循环位置，长按、跨块和跳入后半音时都保持衰减。
    level *= std::exp(-loss * offset);
    fade = std::exp(-loss / rate);
}
} // namespace pluck
