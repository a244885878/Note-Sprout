#include "strings.h"
#include <algorithm>
#include <cmath>

namespace piano {
Strings::Strings(unsigned rate) : lifetime(2 * rate), fade(std::max(1u, rate * 6 / 1000)) {
    constexpr double tau = 6.283185307179586;
    follow = 1 - std::exp(-tau * 30 / rate);
    for (int key = 21; key <= 108; ++key) {
        const double hz = 440 * std::exp2((key - 69) / 12.);
        if (hz >= 0.45 * rate)
            break;
        auto &m = modes[count++];
        const double angle = tau * hz / rate;
        m.cosine = std::cos(angle);
        m.sine = std::sin(angle);
        const double position = (key - 21) / 87.;
        const double tail = 0.96 - 0.55 * position;
        m.closed = std::exp(-6.907755 / (tail * rate));
        m.extra = std::exp(-6.907755 / (1.65 * tail * rate)) - m.closed;
        m.drive = 2 * (1 - m.closed) * 0.085 / (1 + hz / 3200);
        m.pan = (position - 0.5) * 0.52;
    }
}
void Strings::reset() {
    for (auto &m : modes)
        m.x = m.y = 0;
    remaining = cutoff = 0;
    low = 0;
}
void Strings::silence() {
    if (active() && !cutoff)
        cutoff = fade;
}
void Strings::apply(float *stereo, unsigned frames, float pedal) {
    for (unsigned i = 0; i < frames; ++i) {
        float *out = stereo + 2 * i;
        // 只取钢琴干声。共鸣输出不送回激励端，连续强击也不会形成正反馈。
        const double body = (static_cast<double>(out[0]) + out[1]) * 0.5;
        if (std::abs(body) > 1e-7) {
            if (cutoff)
                reset();
            remaining = lifetime;
        }
        if (!remaining)
            continue;
        low += (body - low) * follow;
        const double force = body - low;
        double center = 0, side = 0;
        for (unsigned k = 0; k < count; ++k) {
            auto &m = modes[k];
            const double r = m.closed + pedal * m.extra;
            const double x = m.x;
            m.x = r * (m.cosine * x - m.sine * m.y) + m.drive * force;
            m.y = r * (m.sine * x + m.cosine * m.y);
            center += m.x;
            side += m.pan * m.x;
        }
        const double gain = cutoff ? static_cast<double>(cutoff) / fade : 1;
        out[0] += static_cast<float>(gain * (center - side));
        out[1] += static_cast<float>(gain * (center + side));
        if (!--remaining || (cutoff && !--cutoff))
            reset();
    }
}
} // namespace piano
