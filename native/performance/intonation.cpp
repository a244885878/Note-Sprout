#include "lead.h"
#include "../instruments/piano.h"
#include <complex>

namespace lead {
namespace {
constexpr int rate = 24000, radius = 720, hop = 480, orders = 8, maxPoints = 64;
constexpr double pi = 3.141592653589793;

struct Partial {
    double power = 0, cents = 0;
};
struct Window {
    std::array<Partial, orders> partials{};
    double peak = 0;
    bool offset(double &value) const {
        // 只信任能量足够、各次泛音指向同一音高的录音片段。
        if (peak < 1e-5)
            return false;
        double w = 0, sum = 0, squares = 0;
        for (int j = 0; j < orders; ++j) {
            const auto [energy, cents] = partials[j];
            if (energy < peak * .01 || std::abs(cents) > 80)
                continue;
            const double weight = energy / std::sqrt(j + 1);
            sum += weight * cents;
            squares += weight * cents * cents;
            w += weight;
        }
        if (!w)
            return false;
        value = sum / w;
        return squares / w - value * value < 12 * 12;
    }
};

using Complex = std::complex<double>;
// 所有分区使用相同的 60 ms 分析窗，窗函数与导数仅计算一次。
const auto weights = [] {
    struct Weight {
        double window, slope;
    };
    std::array<Weight, 2 * radius> values;
    for (int i = 0; i < 2 * radius; ++i) {
        const double angle = (i - radius) * pi / radius;
        values[i] = {1 + std::cos(angle), std::sin(angle) * pi / radius};
    }
    return values;
}();
// 同时求汉宁窗下的复振幅及其对窗中心的导数。相位的变化率给出相对
// 目标谐波的频率差，无需追踪整段相位，也不把振幅的变化当成音高变化。
void measure(const int16_t *pcm, int count, double hz, int order, Window *out, int period = 0) {
    // 把实部、虚部及两路导数放在相邻位置，使用相同的采样值做四路累加。
    using Kernel = std::array<float, 4>;
    std::array<Kernel, 2 * radius> filter;
    const double omega = 2 * pi * hz * order / rate;
    const auto step = std::polar(1., -omega);
    Complex wave = 1;
    for (int k = 0; k < 2 * radius; ++k) {
        const auto a = wave * weights[k].window, b = wave * weights[k].slope;
        filter[k] = {float(a.real()), float(a.imag()), float(b.real()), float(b.imag())};
        wave *= step;
    }
    for (int i = 0; i < count; ++i) {
        const auto *p = pcm + (period ? (i * period + count / 2) / count : i * hop);
        std::array<Kernel, 4> group{};
        for (int k = 0; k < 2 * radius; k += 4)
            for (int j = 0; j < 4; ++j)
                for (int col = 0; col < 4; ++col)
                    group[j][col] += float(p[k + j]) * filter[k + j][col];
        Kernel sums{};
        for (const auto &row : group)
            for (int j = 0; j < 4; ++j)
                sums[j] += row[j];
        const Complex a{sums[0], sums[1]}, b{sums[2], sums[3]};
        const double power = std::norm(a);
        if (power < 1)
            continue;
        const double speed = 1 + std::imag(b * std::conj(a)) / (power * omega);
        const double energy = power / std::pow(32768. * radius, 2);
        out[i].peak = std::max(out[i].peak, energy);
        out[i].partials[order - 1] = {energy, 1200 * std::log2(std::max(.5, speed))};
    }
}
} // namespace

// 原来的校音曲线在循环起点结束。围绕首尾取相同的周期窗，测量循环内部
// 仍在重复的揉弦。只消去其中一部分，保留原采样的平均音高和细微变化。
void LoopTuning::prepare(const int16_t *data, int length, double hz) {
    points.clear();
    if (length < 6 * hop || length > maxPoints * hop)
        return;
    const int n = (length + hop / 2) / hop;
    std::vector<int16_t> wrapped(length + 2 * radius);
    for (int k = -radius; k < length + radius; ++k)
        wrapped[k + radius] = data[(length + k) % length];
    std::array<Window, maxPoints> windows{};
    for (int order = 1; order <= orders && order * hz <= 9000; ++order)
        measure(wrapped.data(), n, hz, order, windows.data(), length);

    std::array<double, maxPoints> drift{};
    std::array<bool, maxPoints> valid{};
    int reliable = 0;
    for (int i = 0; i < n; ++i) {
        valid[i] = windows[i].offset(drift[i]);
        reliable += valid[i];
    }
    if (reliable * 5 < 4 * n)
        return;
    double mean = 0;
    for (int i = 0; i < n; ++i) {
        if (!valid[i]) {
            // 泛音暂时分歧时仅允许两个可信窗口跨过一个缺口。
            const int left = (i + n - 1) % n, right = (i + 1) % n;
            if (!valid[left] || !valid[right] || std::abs(drift[left] - drift[right]) > 24)
                return;
            drift[i] = .5 * (drift[left] + drift[right]);
        }
        mean += drift[i] / n;
    }
    // 低于 2 音分的均方根波动保留。用小幅速率变化近似音分，
    // 扣除限幅后的均值，保证积分走完恰好一圈。
    double power = 0, center = 0;
    for (int i = 0; i < n; ++i) {
        const auto delta = drift[i] - mean;
        power += delta * delta;
        drift[i] = -.65 * std::clamp(delta, -20., 20.) * std::log(2.) / 1200;
        center += drift[i] / n;
    }
    if (power < 4 * n)
        return;
    // 分段线性速度对应二次位置插值，首尾斜率相等。
    scale = double(n) / length;
    points.reserve(n + 1);
    double offset = 0;
    for (int i = 0; i <= n; ++i) {
        const auto slope = (drift[i % n] - center) / scale;
        if (i)
            offset += .5 * (slope + points.back().slope);
        points.push_back({offset, slope});
    }
}

// 采样自带的揉弦会与原唱的音高曲线相加。加载时每 20 ms 检查一次
// 现有校音后的残余摆动，只做部分抵消，给演奏本身保留细节。
void stabilize(piano::Sample &result, const int16_t *pcm, int frames, int loop, double hz,
               const double *pairs, int count) {
    if (count < 2 || hz < 95 || loop < 2 * radius + 4 * hop ||
        std::abs(pairs[2 * count - 2] * rate - loop) > 2)
        return;
    const int n = 1 + (loop - 2 * radius) / hop;
    if (n > maxPoints - 2)
        return;
    std::array<Window, maxPoints> windows{};
    for (int order = 1; order <= orders && order * hz <= 9000; ++order)
        measure(pcm, n, hz, order, windows.data());

    std::array<double, maxPoints> original{}, residual{};
    std::array<bool, maxPoints> reliable{};
    int valid = 0, left = 0;
    for (int i = 0; i < n; ++i) {
        const double t = (radius + i * hop) / double(rate);
        while (left + 1 < count - 1 && pairs[2 * left + 2] < t)
            ++left;
        const auto *p = pairs + 2 * left;
        const auto f = std::clamp((t - p[0]) / (p[2] - p[0]), 0., 1.);
        original[i] = p[1] + f * (p[3] - p[1]);
        double offset;
        if (windows[i].offset(offset)) {
            ++valid;
            reliable[i] = true;
            residual[i] = offset + original[i];
        }
    }
    if (valid < 5 || valid * 2 < n)
        return;
    // 乐器的基音和泛音短暂分歧时，校音量突然归零会让长音晃一下。
    // 只填补一到两窗，两侧偏向一致且中间的基音也支持时才延续校音。
    for (int i = 1; i < n - 1; ++i) {
        if (reliable[i])
            continue;
        const int left = i - 1;
        while (i < n && !reliable[i])
            ++i;
        if (i == n || i - left > 3 || residual[left] * residual[i] <= 0)
            continue;
        for (int j = left + 1; j < i; ++j) {
            const auto &w = windows[j];
            const auto base = w.partials[0];
            const auto heard = base.cents + original[j];
            if (w.peak < 1.e-5 || base.power < w.peak * .5 || std::abs(base.cents) > 80 ||
                heard * residual[left] <= 0)
                continue;
            const double amount = double(j - left) / (i - left);
            const double center = residual[left] + amount * (residual[i] - residual[left]);
            residual[j] = std::clamp(heard, std::min(0., center - 6), std::max(0., center + 6));
        }
    }
    std::array<double, 2 * maxPoints> points{};
    for (int i = 0; i < n; ++i) {
        // 相邻帧不支持的孤立偏差最多再保留 5 音分。单次校正不超过 12.6 音分。
        const auto a = residual[std::max(0, i - 1)], b = residual[std::min(n - 1, i + 1)];
        const double drift =
            std::clamp(residual[i], std::min(0., std::min(a, b) - 5), std::max(0., std::max(a, b) + 5));
        points[2 * i + 2] = (radius + i * hop) / double(rate);
        points[2 * i + 3] = std::clamp(original[i] - .7 * std::clamp(drift, -18., 18.), -100., 100.);
    }
    points[1] = points[3];
    points[2 * n + 2] = loop / double(rate);
    points[2 * n + 3] = pairs[2 * count - 1];
    result.setup(points.data(), n + 2, pcm, frames, 1, 0);
}
} // namespace lead
