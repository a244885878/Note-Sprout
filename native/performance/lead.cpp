#include "lead.h"
#include <cmath>

namespace lead {
void Response::measure(const int16_t *samples, int frames, int channels, int loop) {
    level.fill(1);
    masked.fill(1);
    held.fill(1);
    double head = 0;
    // 控制线程上测量双声道琴身，不用不同琴键共用一条衰减曲线。
    constexpr int stride = 2400;
    for (int i = 1; i <= last; ++i) {
        const auto start = stride * (i - 1), end = std::min(frames, stride * (i + 1));
        if (end <= start) {
            level[i] = level[i - 1];
            masked[i] = masked[i - 1];
            held[i] = held[i - 1];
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
        const double loss = 10 * std::log10((head + 1) / (power + 1));
        const double deficit = std::clamp(loss - .35 * (i - 1), 0., 18.);
        const double base = std::min(10., .62 * deficit);
        const double top = std::min({12., deficit, base + std::min(6., 1.8 * (i - 1))});
        level[i] = static_cast<float>(std::pow(10., base / 20));
        masked[i] = static_cast<float>(std::pow(10., top / 20));
        // 弦乐、管乐原采样起音较慢，进入稳定段后可能比开头高出数倍。保留些许运弓变化。
        held[i] = static_cast<float>(std::pow(10., std::clamp(.68 * loss, -8.5, 1.5) / 20));
    }
    // 对稳定段按处理后的实际峰值留余量。晚到的运弓峰值不能再次压低句首。
    // 线性插值不会超出相邻端点，循环后的增益也要计入。
    const auto repeat = *std::max_element(held.begin() + std::min(last, frames / stride), held.end());
    heldPeak = 0;
    for (int i = 0; i <= last && i * stride < frames; ++i) {
        const auto end = i == last ? frames : std::min(frames, (i + 1) * stride);
        auto gain = std::max(held[i], held[std::min(last, i + 1)]);
        if (loop && end >= loop)
            gain = std::max(gain, repeat);
        int peak = 0;
        for (int ch = 0; ch < channels; ++ch)
            for (int k = i * stride; k < end; ++k)
                peak = std::max(peak, std::abs(static_cast<int>(samples[ch * frames + k])));
        heldPeak = std::max(heldPeak, gain * peak / 32768.);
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
void Envelope::connect(const Response &response, ns_line line, unsigned rate, double phase,
                       double advance, uint64_t offset, uint64_t length) {
    begin(response, {0, line.before, line.after, 0}, rate, phase, advance);
    age = offset;
    attack = std::llround(line.attack * rate);
    progress = static_cast<double>(offset) / std::max<uint64_t>(1, offset + length);
    retime(length);
    endChange = static_cast<float>(std::pow(10., line.end_db / 20) - 1);
}
} // namespace lead
