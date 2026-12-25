#include "pitch.hpp"

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <numeric>

namespace notesprout {
namespace {

constexpr double tau = 6.283185307179586;
using Note = std::array<int, 3>;

struct Frame {
    double midi;
    double periodicity;
    bool harmonics;
};

// 用 Hann 窗测指定频率的能量。递推计算投影，避免对每个样本调用三角函数。
double linePower(const std::vector<double>& windowed, double cycles) {
    const double coeff = 2 * std::cos(tau * cycles);
    double u = 0, v = 0;
    for (double x : windowed) {
        const double next = x + coeff * u - v;
        v = u;
        u = next;
    }
    return u * u + v * v - coeff * u * v;
}

// 主峰位于二次泛音时不能直接向上翻八度。要求基音和上方分音都能
// 独立辨认，并排除有明显低八度奇次谐波的情形。
bool harmonicSupport(const float* x, int n, double cycles) {
    std::vector<double> windowed(n);
    for (int i = 0; i < n; ++i)
        windowed[i] = x[i] * (1 - std::cos(tau * i / n));
    const auto power = [&](double k) {
        return k * cycles < 0.48 ? linePower(windowed, k * cycles) : 0.;
    };
    const double base = power(1);
    const double upper = power(2) + power(3) + power(4);
    const double lower = power(0.5) + power(1.5) + power(2.5);
    return base > 0.04 * upper && upper > 0.01 * base && lower < 0.015 * (base + upper);
}

Frame analyze(const float* x, int n, double rate) {
    // 归一化自相关，两侧使用相同的有效区间。挑最短的强周期，
    // 再做三点插值，避免整数采样点量化高音。
    const int first = static_cast<int>(rate / 850);
    const int last = std::min(n / 3, static_cast<int>(rate / 65));
    std::vector<double> corr(last + 2);
    double best = 0;
    for (int lag = first - 1; lag <= last + 1; ++lag) {
        double cross = 0, total = 0;
        for (int i = lag; i < n; ++i) {
            const double a = x[i], b = x[i - lag];
            cross += a * b;
            total += a * a + b * b;
        }
        corr[lag] = total > 0 ? 2 * cross / total : 0;
        best = std::max(best, corr[lag]);
    }
    for (int lag = first; lag <= last; ++lag) {
        const double y = corr[lag], a = corr[lag - 1], b = corr[lag + 1];
        if (y < 0.55 || y < best - 0.075 || y <= a || y <= b)
            continue;
        const double period = lag + 0.5 * (a - b) / (a + b - 2 * y);
        const double midi = 69 + 12 * std::log2(rate / period / 440);
        return {midi, y, harmonicSupport(x, n, 1 / period)};
    }
    return {};
}

PitchCheck measure(const std::vector<float>& samples, double rate, const Note& note) {
    const PitchCheck unknown{0, 0, note[2]};
    if (note[0] < 0 || note[1] <= note[0] || note[1] * rate / 1000 > samples.size() + 1)
        return unknown;
    const auto start = static_cast<std::size_t>(note[0] * rate / 1000);
    const int width = static_cast<int>(rate * 0.07);
    const auto end = std::min(samples.size(), static_cast<std::size_t>(note[1] * rate / 1000));
    if (end < start + width)
        return unknown;
    // 长音均匀取样，限制每个音的开销。每一帧都在该音内部，不跨换气点。
    const auto span = end - start - width;
    const int count = 1 + static_cast<int>(std::min<std::size_t>(40, span / (rate * 0.012)));
    std::vector<Frame> frames;
    for (int i = 0; i < count; ++i) {
        const auto* x = samples.data() + start + (2 * i + 1) * span / (2 * count);
        const double energy = std::inner_product(x, x + width, x, 0.);
        if (energy < width * 0.000025 || !std::isfinite(energy))
            continue;
        const auto frame = analyze(x, width, rate);
        if (frame.midi > 0)
            frames.push_back(frame);
    }
    if (frames.empty())
        return unknown;
    std::sort(frames.begin(), frames.end(), [](const Frame& a, const Frame& b) {
        return a.midi < b.midi;
    });
    const double midi = frames[frames.size() / 2].midi;
    double periodicity = 0, weighted = 0;
    int stable = 0, supported = 0;
    for (const auto& frame : frames) {
        if (std::abs(frame.midi - midi) > 0.48)
            continue;
        ++stable;
        supported += frame.harmonics;
        periodicity += frame.periodicity;
        weighted += frame.midi * frame.periodicity;
    }
    const double estimate = weighted / periodicity;
    const double confidence = (0.8 * periodicity + 0.2 * supported) / count;
    const int target = static_cast<int>(std::round(estimate));
    const bool voiced = stable >= 6 && confidence > 0.76 && supported >= 0.75 * stable;
    return {estimate, std::clamp(confidence, 0., 1.), voiced ? target : note[2]};
}

// 以待核音符为原点，前后各比较六个相邻音。允许一个字在另一遍
// 被拆成多个音，但同一个参考音只能使用一次，中心音不参与匹配。
bool sameContext(const std::vector<Note>& notes, int i, int j) {
    const int count = static_cast<int>(notes.size());
    int matches = 0;
    for (int direction : {-1, 1}) {
        int next = 1;
        for (int offset = 1; offset <= 6; ++offset) {
            const int p = i + direction * offset;
            if (p < 0 || p >= count)
                break;
            for (int k = next; k <= 8; ++k) {
                const int q = j + direction * k;
                if (q < 0 || q >= count)
                    break;
                const double delta = (double(notes[p][0]) - notes[i][0]) -
                                     (double(notes[q][0]) - notes[j][0]);
                if (std::abs(delta) <= 90 && notes[p][2] == notes[q][2]) {
                    ++matches;
                    next = k + 1;
                    break;
                }
            }
        }
    }
    return matches >= 9;
}

int resolve(const std::vector<Note>& notes, const std::vector<PitchCheck>& checks, int i) {
    const int original = notes[i][2];
    const auto& evidence = checks[i];
    const int key = evidence.suggested;
    if (key == original || original < 21 || original > 108)
        return original;
    const int distance = std::abs(key - original);
    const double offset = std::abs(evidence.midi - key);
    const int count = static_cast<int>(notes.size());
    // 叠唱中低声部也有独立谐波。只在原谱出现孤立的大跳、修正后
    // 又能与两侧可靠的人声音高接续时，才允许翻八度。
    if (distance == 12) {
        if (i == 0 || i + 1 == count || evidence.confidence < 0.88 || offset > 0.25)
            return original;
        for (int j : {i - 1, i + 1}) {
            const auto& side = checks[j];
            const double gap = double(notes[std::max(i, j)][0]) - notes[std::min(i, j)][1];
            if (gap < 0 || gap > 100 || side.confidence < 0.7 ||
                std::abs(side.midi - notes[j][2]) > 0.45 || std::abs(side.midi - key) > 4.5)
                return original;
        }
        return key;
    }
    if (distance > 2)
        return original;
    // 半音边缘尤其容易误判。两处相隔至少五秒的重复乐句都须有
    // 稳定的目标键。只要出现可信的原键反例，就保留原谱。
    const bool clear = evidence.confidence >= 0.9 && offset < 0.22;
    if (!clear && (distance != 1 || notes[i][1] - notes[i][0] < 160))
        return original;
    const double length = double(notes[i][1]) - notes[i][0];
    int repeats = 0;
    double last = -5000;
    for (int j = 0; j < count; ++j) {
        const auto& ref = notes[j];
        if ((ref[2] != key && ref[2] != original) || checks[j].confidence < 0.75 ||
            std::abs(checks[j].midi - ref[2]) > 0.25 ||
            std::abs(double(ref[0]) - notes[i][0]) < 5000 ||
            std::abs((double(ref[1]) - ref[0]) - length) > 0.3 * length ||
            !sameContext(notes, i, j))
            continue;
        if (ref[2] == original)
            return original;
        if (ref[0] - last >= 5000) {
            last = ref[0];
            ++repeats;
        }
    }
    return clear || repeats >= 2 ? key : original;
}

}  // namespace

std::vector<PitchCheck> checkPitch(const std::vector<float>& mono, int sampleRate,
                                  const std::vector<Note>& notes) {
    std::vector<PitchCheck> result;
    result.reserve(notes.size());
    // 降采样至约 8 kHz。移除直流与很慢的漂移，避免低频残留抬高短时相关度。
    if (sampleRate < 8000 || sampleRate > 384000 || mono.empty()) {
        for (const auto& note : notes)
            result.push_back({0, 0, note[2]});
        return result;
    }
    const int step = sampleRate / 8000;
    const double rate = static_cast<double>(sampleRate) / step;
    const double pole = std::exp(-tau * 50 / rate);
    std::vector<float> samples(mono.size() / step);
    double low = 0;
    for (std::size_t i = 0; i < samples.size(); ++i) {
        const auto* x = mono.data() + i * step;
        double value = std::accumulate(x, x + step, 0.) / step;
        if (!std::isfinite(value))
            value = 0;
        low += (1 - pole) * (value - low);
        samples[i] = static_cast<float>(value - low);
    }
    for (const auto& note : notes)
        result.push_back(measure(samples, rate, note));
    for (std::size_t i = 0; i < notes.size(); ++i)
        result[i].suggested = resolve(notes, result, static_cast<int>(i));
    return result;
}

}  // namespace notesprout
