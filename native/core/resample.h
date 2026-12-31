#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <vector>

namespace sampling {
// 琴音按 24 kHz 录制。整数位置不延迟，分数位置用对称的 Blackman 窗 sinc。
// 相邻两行间再插值，避免慢放时指针在相位格之间跳变。
constexpr int phases = 64, maxSpan = 256;
struct Filter {
    int span = 0;
    double cutoff = 0;
    std::vector<float> rows;

    void prepare(double frequency) {
        constexpr double pi = 3.14159265358979323846;
        cutoff = frequency;
        span = 16;
        // 半窗约保留 13 个过零点。总长度取 8 的倍数，供下方分组累加。
        if (cutoff < 1)
            span = std::clamp(4 * int(std::ceil(13. / (4 * cutoff))), 24, maxSpan);
        rows.resize(2 * span * (phases + 1));
        for (int i = 0; i <= phases; ++i) {
            auto *row = rows.data() + 2 * span * i;
            double total = 0;
            for (int j = 0; j < 2 * span; ++j) {
                const double x = j + 1 - span - double(i) / phases;
                const double a = pi * x / span;
                const double window = .42 + .5 * std::cos(a) + .08 * std::cos(2 * a);
                const double value = window * (x == 0 ? cutoff : std::sin(pi * cutoff * x) / (pi * x));
                row[j] = static_cast<float>(value);
                total += value;
            }
            // 每个相位的直流增益一致，同时完成 16 位采样归一化。
            for (int j = 0; j < 2 * span; ++j)
                row[j] = static_cast<float>(row[j] / (32768. * total));
        }
    }

    template <int channels>
    std::array<float, channels> read(const int16_t *data, int size, int loop, bool wrapped, int k,
                                     double fraction) const {
        // 原速或降速时，落在原始采样点的帧无需卷积。升速仍需低通。
        if (fraction == 0 && cutoff == 1 && k < size) {
            std::array<float, channels> direct;
            for (int ch = 0; ch < channels; ++ch)
                direct[ch] = data[ch * size + k] / 32768.f;
            return direct;
        }
        const int taps = 2 * span;
        const int first = k + 1 - span;
        const int16_t *p[channels];
        int16_t edge[channels][2 * maxSpan];
        if (first >= (wrapped ? loop : 0) && first + taps <= size) {
            for (int ch = 0; ch < channels; ++ch)
                p[ch] = data + ch * size + first;
        } else {
            // 只在端点展开小窗。首次经过保留起奏，回环后从循环尾部取左侧样本。
            // 单帧循环也允许，不能假定循环长度大于读窗。
            int i = first;
            if (loop && wrapped && i < loop) {
                const int period = size - loop;
                i = loop + ((i - loop) % period + period) % period;
            }
            for (int j = 0; j < taps; ++j) {
                if (loop && i >= size)
                    i = loop;
                for (int ch = 0; ch < channels; ++ch)
                    edge[ch][j] = data[ch * size + std::clamp(i, 0, size - 1)];
                ++i;
            }
            for (int ch = 0; ch < channels; ++ch)
                p[ch] = edge[ch];
        }
        const double phase = fraction * phases;
        const int index = std::min(static_cast<int>(phase), phases - 1);
        const float t = static_cast<float>(phase - index);
        const auto *a = rows.data() + taps * index;
        const auto *b = a + taps;
        // 两声道共享同一组权重。只卷积相对中心帧的差值，让常量段逐位保持恒定。
        float sum[channels][8]{};
        for (int j = 0; j < taps; j += 8) {
            for (int m = 0; m < 8; ++m) {
                const int i = j + m;
                const auto weight = t == 0 ? a[i] : a[i] + t * (b[i] - a[i]);
                for (int ch = 0; ch < channels; ++ch)
                    sum[ch][m] += (float(p[ch][i]) - p[ch][span - 1]) * weight;
            }
        }
        std::array<float, channels> result;
        for (int ch = 0; ch < channels; ++ch) {
            auto &s = sum[ch];
            for (int m = 0; m < 4; ++m)
                s[m] += s[m + 4];
            result[ch] = p[ch][span - 1] / 32768.f + ((s[0] + s[2]) + (s[1] + s[3]));
        }
        return result;
    }

    float sample(const int16_t *data, int size, int loop, bool wrapped, int k, double fraction) const {
        return read<1>(data, size, loop, wrapped, k, fraction)[0];
    }
};

class Bank {
    // 常用移调按半音分档。大幅升调时加长读窗，使相对过渡带不会变宽。
    static constexpr int bands = 60;
    std::array<Filter, bands + 1> filters;
    Bank() {
        for (int i = 0; i <= bands; ++i)
            filters[i].prepare(std::exp2(-i / 12.));
    }

  public:
    // 只由控制端创建引擎时初始化，音频回调不建表、不分配内存。
    static const Bank &shared() {
        static const Bank bank;
        return bank;
    }
    // 每帧跨过多个原采样点时降低截止频率。按整音最高速率只选择一次，
    // 避免揉弦经过频带边界时来回切换音色。
    const Filter &forStep(double step) const {
        if (step <= 1)
            return filters.front();
        const auto it = std::lower_bound(filters.begin(), filters.end(), .925 / step,
                                         [](const Filter &f, double hz) { return f.cutoff > hz; });
        return it == filters.end() ? filters.back() : *it;
    }
};

// 24 kHz 样本之间也可能有波峰。只在控制端复核接近局部峰值的极值点，
// 包含平顶的两端。左右声道共用同一个峰值，不能分别截掉瞬态。
inline float reconstructedPeak(const int16_t *p, int frames, int loop, int begin, int end, float peak) {
    const auto &filter = Bank::shared().forStep(1);
    // 门槛只取整数采样峰值。不能让先测到的波峰遮住稍后更高的波峰。
    const auto floor = peak * .75f * 32768.f;
    for (int i = begin; i < end; ++i) {
        const int x = p[i];
        if (std::abs(x) < floor)
            continue;
        const int a = i ? p[i - 1] : x;
        const int b = i + 1 < frames ? p[i + 1] : loop ? p[loop] : x;
        if ((a == x && b == x) || !((x >= a && x >= b) || (x <= a && x <= b)))
            continue;
        for (const double phase : {.25, .5}) {
            peak = std::max(peak, std::abs(filter.sample(p, frames, loop, false, i, phase)));
            if (i)
                peak = std::max(peak, std::abs(filter.sample(p, frames, loop, false, i - 1, 1 - phase)));
        }
    }
    // 首圈接缝的左半窗仍含起音。真正回环时改用循环尾部，这两种波形
    // 要分别留余量，尤其不能漏掉比半窗更短的循环。
    if (loop) {
        const int stop = std::min(end, loop + filter.span);
        for (int i = std::max(begin, loop); i < stop; ++i)
            for (const double phase : {.25, .5, .75})
                peak = std::max(peak, std::abs(filter.sample(p, frames, loop, true, i, phase)));
    }
    return peak;
}
} // namespace sampling
