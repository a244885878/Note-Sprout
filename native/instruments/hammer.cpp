#include "piano.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <complex>

namespace piano {
namespace {
using Phasor = std::complex<double>;
constexpr int ms = 24, radius = 20 * ms, hop = 2 * ms;
constexpr double tau = 6.283185307179586;
constexpr int framesNeeded = Sample::headFrames + radius;
const auto window = [] {
    std::array<double, 2 * radius> w{};
    for (int i = 0; i < 2 * radius; ++i)
        w[i] = (1 - std::cos(tau * i / (2 * radius))) / radius;
    return w;
}();
double smooth(double t) {
    t = std::clamp(t, 0., 1.);
    return t * t * (3 - 2 * t);
}
} // namespace

// 仅在控制线程准备示范用的琴头。个别击弦的基频在起音后会滑向稳定段，
// 同期泛音已经稳定，整段变速会使原本准确的泛音一起跑调。
void Sample::prepareHead(const int16_t *data, int frames, int channels, int loop, double hz) {
    head.clear();
    headPeak = 0;
    // 40 ms 分析窗至少容纳五个周期，二次泛音必须低于奈奎斯特频率。
    if (channels != 2 || frames < framesNeeded || (loop && loop < headFrames) || hz < 125 || hz >= 6000)
        return;

    std::array<Phasor, framesNeeded> carrier;
    const auto step = std::polar(1., tau * hz / 24000.);
    carrier[0] = 1.;
    for (int i = 1; i < framesNeeded; ++i)
        carrier[i] = carrier[i - 1] * step;
    const auto measure = [&](int center, int channel, int order = 1) {
        Phasor sum{};
        for (int i = std::max(0, center - radius); i < center + radius; ++i) {
            const auto wave = carrier[i];
            const double x =
                channel < 0 ? .5 * (data[i] + data[frames + i]) : data[channel * frames + i];
            sum += x * window[i - center + radius] * (order == 1 ? wave : wave * wave);
        }
        return std::conj(sum);
    };

    constexpr int early = 26 * ms, body = 112 * ms;
    const auto fundamental = measure(early, -1), stable = measure(body, -1);
    const auto overtone = measure(early, -1, 2), second = measure(body, -1, 2);
    // 各段都要有足够信号。只修正基频偏移至少 10 音分且二次泛音在 5 音分以内的琴头。
    const double cycles = hz * (body - early) / 24000.;
    const double threshold = tau * cycles * std::expm1(std::log(2.) * 10 / 1200);
    if (std::min({std::abs(fundamental), std::abs(stable), std::abs(overtone), std::abs(second)}) <
            .025 * 32768 ||
        std::abs(std::arg(stable * std::conj(fundamental))) < threshold ||
        std::abs(std::arg(second * std::conj(overtone))) > threshold ||
        std::abs(std::arg(measure(136 * ms, -1) * std::conj(stable))) > .2)
        return;

    std::vector<int16_t> adjusted(headFrames * 2);
    double peak = 0;
    for (int ch = 0; ch < 2; ++ch) {
        const auto anchor = measure(body, ch);
        if (std::abs(anchor) < .025 * 32768)
            return;
        const auto direction = anchor / std::abs(anchor);
        // 按声道保留琴身的相位差和每个短窗的振幅，只混入基频的差值。
        const auto correction = [&](int i) {
            const auto partial = measure(i, ch);
            return direction * std::abs(partial) - partial;
        };
        auto next = correction(0);
        double before = 0, after = 0;
        for (int start = 0; start < headFrames; start += hop) {
            const auto prev = next;
            next = correction(start + hop);
            for (int j = 0; j < hop; ++j) {
                const int i = start + j;
                const auto delta = prev + (next - prev) * (double(j) / hop);
                const auto weight =
                    .96 * smooth((i - 4. * ms) / (10 * ms)) * smooth((headFrames - i) / (36. * ms));
                const double raw = data[ch * frames + i];
                const double sample = raw + weight * (carrier[i] * delta).real();
                if (std::abs(sample) > 32767)
                    return;
                const auto value = static_cast<int16_t>(std::lround(sample));
                adjusted[ch * headFrames + i] = value;
                peak = std::max(peak, std::abs(double(value)));
                before += raw * raw;
                after += sample * sample;
            }
        }
        // 单侧能量变化接近 1 dB 时，两侧都沿用原采样。
        if (after < .8 * before || after > 1.25 * before)
            return;
    }
    head.swap(adjusted);
    headPeak = peak / 32768.;
}
} // namespace piano
