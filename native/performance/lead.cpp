#include "lead.h"
#include <cmath>

namespace lead {
void Response::measure(const int16_t *samples, int frames, int channels) {
    level.fill(1);
    masked.fill(1);
    double head = 0;
    // 控制线程上测量双声道琴身，不用不同琴键共用一条衰减曲线。
    constexpr int stride = 2400;
    for (int i = 1; i <= last; ++i) {
        const auto start = stride * (i - 1), end = std::min(frames, stride * (i + 1));
        if (end <= start) {
            level[i] = level[i - 1];
            masked[i] = masked[i - 1];
            continue;
        }
        double energy = 0;
        for (int ch = 0; ch < channels; ++ch)
            for (int k = start; k < end; ++k) {
                const double x = samples[frames * ch + k];
                energy += x * x;
            }
        const double power = energy / ((end - start) * channels);
        if (i == 1)
            head = power;
        // 只偿还过快损失的部分，保留至少每秒 3.5 dB 的自然减弱（不再额外衰减慢音）。
        const double deficit =
            std::clamp(10 * std::log10((head + 1) / (power + 1)) - .35 * (i - 1), 0., 18.);
        const double base = std::min(10., .62 * deficit);
        const double top = std::min({12., deficit, base + std::min(6., 1.8 * (i - 1))});
        level[i] = static_cast<float>(std::pow(10., base / 20));
        masked[i] = static_cast<float>(std::pow(10., top / 20));
    }
}

void Envelope::begin(const Response &response, ns_contour shape, unsigned rate, double phase,
                     double advance) {
    source = &response;
    position = std::min<double>(Response::last, phase / 2400);
    step = advance / 2400;
    soft = static_cast<float>(.34 * shape.softness);
    support = static_cast<float>(shape.support / 6);
    tail = std::llround(shape.after * rate);
    span = tail + std::llround(shape.before * rate);
}
} // namespace lead
