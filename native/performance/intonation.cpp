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
        // 先求各次谐波按能量加权的频偏。偏差小于 4 音分时保留原估计。
        if (peak < 1e-5)
            return false;
        std::array<double, orders> power{};
        double w = 0, sum = 0, squares = 0, highest = 0, principal = 0;
        for (int j = 0; j < orders; ++j) {
            const auto [energy, cents] = partials[j];
            if (energy < peak * .01 || std::abs(cents) > 80)
                continue;
            const double weight = energy / std::sqrt(j + 1);
            power[j] = weight;
            if (weight > highest) {
                highest = weight;
                principal = cents;
            }
            sum += weight * cents;
            squares += weight * cents * cents;
            w += weight;
        }
        if (!w)
            return false;
        value = sum / w;
        const auto variance = squares / w - value * value;
        const bool reliable = variance < 12 * 12;
        if (variance < 4 * 4 || highest < .3 * peak)
            return reliable;
        // 弓弦和圆号的不同谐波有时朝相反方向摆动。最强的一组至少占
        // 一半才可移动估计值。原本不可信的窗还要有更强支持。
        double consensus = 0, weighted = 0;
        for (int j = 0; j < orders; ++j) {
            const double cents = partials[j].cents;
            const double support = std::clamp((12 - std::abs(cents - principal)) / 6, 0., 1.);
            const double weight = support * power[j];
            weighted += weight * cents;
            consensus += weight;
        }
        const double strength = consensus / w;
        if (strength < .5)
            return reliable;
        const auto shift = weighted / consensus - value;
        if (std::abs(shift) < 1)
            return reliable;
        const auto trust = std::min(1., (strength - .5) * 5) * std::min(1., (variance - 16) / 20);
        value += trust * std::clamp(shift, -7., 7.);
        return reliable || (strength > .58 && variance < 22 * 22);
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

// 若循环里基音有 m 个周期，二次谐波应有 2m 个。只在循环频谱独立确认
// 偏了一整个周期时才调整，不能把普通揉弦或临近的弱共振当成跑调。
double binPower(const int16_t *pcm, int length, int bin) {
    const auto step = std::polar(1., -2 * pi * bin / length);
    Complex sum = 0, phase = 1;
    for (int i = 0; i < length; ++i) {
        sum += double(pcm[i]) * phase;
        phase *= step;
    }
    return std::norm(sum);
}

struct Alignment {
    static constexpr int ramp = 720;
    int anchor = 0;
    double body = 0, loop = 0;
};

// 用两个等宽滑动平均提取二次谐波的复振幅。只转动这一项的相位，
// 其余各次泛音、起弓和弓噪沿用原录音。计算只在加载单声道采样时进行。
bool shiftPartial(std::vector<int16_t> &out, const int16_t *pcm, int frames, int length, int bin,
                  int extra, int anchor, int width) {
    const int first = anchor - Alignment::ramp;
    const double omega = 2 * pi * bin / length;
    std::vector<Complex> band(frames - first + 2 * (width - 1));
    for (int j = 0; j < int(band.size()); ++j) {
        const int i = first + j - width + 1;
        const int k = i < frames ? i : i - length;
        band[j] = double(pcm[k]) * std::polar(1., -omega * (i - first));
    }
    for (int pass = 0; pass < 2; ++pass) {
        Complex sum = 0;
        for (int i = 0; i < int(band.size()); ++i) {
            sum += band[i];
            if (i < width - 1)
                continue;
            auto &start = band[i - width + 1];
            const auto old = start;
            start = sum / double(width);
            sum -= old;
        }
        band.resize(band.size() - width + 1);
    }
    std::vector<int16_t> result(pcm, pcm + frames);
    double before = 0, after = 0, peak = 0, newPeak = 0;
    for (int i = first; i < frames; ++i) {
        // 积分线性渐入的移频量，进入循环前已走过整数圈。循环两端相位一致。
        const double elapsed = i - first;
        const double at = elapsed < 2 * Alignment::ramp
                              ? elapsed * elapsed / (4 * Alignment::ramp)
                              : i - anchor;
        const auto source = band[i - first] * std::polar(2., omega * elapsed);
        const auto rotation = std::polar(1., -2 * pi * extra * at / length);
        const auto x = double(pcm[i]);
        const auto y = x + std::real(source * (rotation - 1.));
        if (std::abs(y) > 32767)
            return false;
        result[i] = static_cast<int16_t>(std::lround(y));
        peak = std::max(peak, std::abs(x));
        newPeak = std::max(newPeak, std::abs(y));
        before += x * x;
        after += y * y;
        if ((i - first + 1) % 960 == 0 || i + 1 == frames) {
            if (after < .8 * before || after > 1.25 * before)
                return false;
            before = after = 0;
        }
    }
    if (newPeak > 1.05 * peak)
        return false;
    out.swap(result);
    return true;
}

Alignment alignPartial(std::vector<int16_t> &out, const Window *windows, int n, const int16_t *pcm,
                       int frames, int loop, double hz, double cents) {
    const int length = frames - loop;
    if (hz < 130 || length < 6 * hop || length > maxPoints * hop)
        return {};
    const double cycles = hz / std::exp2(cents / 1200.) * length / rate;
    // 一周期相当于约 10 到 25 音分。偏差更大或过小时不做分量修正。
    if (cycles < 35 || cycles > 85)
        return {};
    const int root = std::lround(cycles), second = std::lround(2 * cycles);
    const int extra = second - 2 * root;
    if (!extra)
        return {};
    // 基音、三次谐波应互相印证，且有半数以上的窗同时检测到更响、
    // 偏向一致的二次谐波。单个不稳定的起音不能决定整段录音。
    int reliable = 0;
    double share = 0;
    for (int i = 0; i < n; ++i) {
        const auto &p = windows[i].partials;
        if (radius + i * hop < rate / 10 || p[1].power < 1e-5 ||
            p[1].power < windows[i].peak * .5 || p[0].power < .02 * p[1].power ||
            p[2].power < .02 * p[1].power || std::max(p[0].power, p[2].power) > .8 * p[1].power ||
            std::abs(p[0].cents - p[2].cents) > 9 || extra * (p[1].cents - p[0].cents) < 8)
            continue;
        ++reliable;
        share += p[1].power / (p[0].power + p[1].power + p[2].power);
    }
    if (reliable < 6 || 2 * reliable <= n)
        return {};
    const auto *tail = pcm + loop;
    const double original = binPower(tail, length, second);
    const double floor = double(length) * length;
    if (binPower(tail, length, root) <= std::max(floor, 4 * binPower(tail, length, root + extra)) ||
        original <= std::max(floor, 4 * binPower(tail, length, 2 * root)))
        return {};
    const int width = std::lround(6 * rate / hz);
    const int earliest = std::max(width + Alignment::ramp, rate * 6 / 100);
    const int anchor = loop - ((loop - earliest) / length) * length;
    if (anchor + Alignment::ramp >= loop ||
        !shiftPartial(out, pcm, frames, length, second, extra, anchor, width))
        return {};
    // 修正后须真正保留第二谐波的能量，不能通过削弱这个频段消除拍频。
    const auto *corrected = out.data() + loop;
    if (binPower(corrected, length, 2 * root) < .8 * original ||
        binPower(corrected, length, second) > .25 * original) {
        out.clear();
        return {};
    }
    const double change = 1200 * std::log2(double(second) / (2 * root));
    return {anchor, change * share / reliable, 1200 * std::log2(hz * length / (rate * root))};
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
void stabilize(piano::Sample &result, std::vector<int16_t> &aligned, const int16_t *pcm, int frames,
               int loop, double hz, const double *pairs, int count) {
    if (count < 2 || hz < minLineHz || loop < 2 * radius + 4 * hop ||
        std::abs(pairs[2 * count - 2] * rate - loop) > 2)
        return;
    const int n = 1 + (loop - 2 * radius) / hop;
    if (n > maxPoints - 2)
        return;
    std::array<Window, maxPoints> windows{};
    for (int order = 1; order <= orders && order * hz <= 9000; ++order)
        measure(pcm, n, hz, order, windows.data());

    std::vector<int16_t> candidate;
    const double last = pairs[2 * count - 1];
    const auto match = alignPartial(candidate, windows.data(), n, pcm, frames, loop, hz, last);
    if (match.anchor) {
        windows = {};
        for (int order = 1; order <= orders && order * hz <= 9000; ++order)
            measure(candidate.data(), n, hz, order, windows.data());
    }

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
        if (match.anchor) {
            const double elapsed = radius + i * hop - match.anchor + Alignment::ramp;
            original[i] += match.body * std::clamp(elapsed / (2 * Alignment::ramp), 0., 1.);
        }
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
    points[2 * n + 3] = match.anchor ? match.loop : last;
    if (result.setup(points.data(), n + 2, pcm, frames, 1, 0))
        aligned.swap(candidate);
}
} // namespace lead
