#include "phrasing.h"
#include <algorithm>
#include <cmath>

namespace {
struct Line {
    const int32_t *n;
    double beat;
    int start(int i) const {
        return n[i * 4];
    }
    int end(int i) const {
        return n[i * 4 + 1];
    }
    int midi(int i) const {
        return n[i * 4 + 2];
    }
    int touch(int i) const {
        return n[i * 4 + 3];
    }
    int length(int i) const {
        return end(i) - start(i);
    }
    int gap(int i) const {
        return start(i + 1) - end(i);
    }
    double span(int i) const {
        return std::clamp(length(i) / beat, 0.12, 1.6);
    }

    // 连唱时优先留在同一句。长句在约八拍处找换气、长音或落拍，避开同键连击。
    int next(int from, int count) const {
        const double silence = std::clamp(0.52 * beat, 135., 355.);
        int best = -1;
        double value = -1e9;
        for (int i = from + 1; i < count; i++) {
            const double space = gap(i - 1), time = (start(i) - start(from)) / beat;
            if (space >= silence ||
                (space >= 0.30 * beat && length(i - 1) >= 1.1 * beat && space >= 95))
                return i;
            if (time < 6.0 || i - from < 3)
                continue;
            if (time >= 11.0 && best >= 0)
                return best;
            const auto phase = start(i) / beat;
            const double strength = 3.4 * space / beat + span(i - 1) - 0.34 * std::abs(8. - time) -
                                    0.75 * std::abs(phase - std::round(phase)) -
                                    (midi(i - 1) == midi(i) ? 0.7 : 0.);
            if (strength > value) {
                best = i;
                value = strength;
            }
        }
        return count;
    }
};

void shape(const Line &line, int from, int stop, int id, int32_t *out) {
    const int size = stop - from;
    double total = 0;
    int lo = 127, hi = 1;
    for (int i = from; i < stop; i++) {
        total += line.touch(i);
        lo = std::min(lo, line.touch(i));
        hi = std::max(hi, line.touch(i));
        out[4 * i] = id;
        out[4 * i + 1] = NS_REGULAR;
        out[4 * i + 2] = out[4 * i + 3] = 0;
    }
    if (size < 3)
        return;
    const double average = total / size;
    const double width = std::max(1, line.start(stop - 1) - line.start(from));
    // 长音、明确写出的重音、旋律转折和实际节拍共同决定主音，避免只抬高最高音。
    int main = from;
    double best = -1e9;
    for (int i = from; i < stop; i++) {
        const int p = line.midi(i);
        const bool turn =
            i > from && i + 1 < stop && (p - line.midi(i - 1)) * (line.midi(i + 1) - p) < 0;
        const double time = (line.start(i) - line.start(from)) / width;
        const double phase = line.start(i) / line.beat;
        const double score = 0.78 * line.span(i) +
                             std::clamp((line.touch(i) - average) * 0.048, -1.3, 1.3) + 0.23 * turn -
                             0.30 * std::abs(phase - std::round(phase)) - 0.65 * std::abs(time - 0.61);
        if (score > best) {
            best = score;
            main = i;
        }
    }
    const double peak = (line.start(main) - line.start(from)) / width;
    double amount = 0, mass = 0;
    // 以主音为顶点做渐强和回落，经过音稍轻。同音型中的弱击只做小幅让位。
    for (int i = from; i < stop; i++) {
        const double time = (line.start(i) - line.start(from)) / width;
        const double arc = 1. - std::abs(time - peak) / std::max(0.30, time < peak ? peak : 1. - peak);
        const bool inside = i > from && i + 1 < stop;
        const int prev = inside ? line.midi(i) - line.midi(i - 1) : 0;
        const int next = inside ? line.midi(i + 1) - line.midi(i) : 0;
        const bool light = inside && i != main && line.length(i) < 0.66 * line.beat &&
                           line.touch(i) < average + 4 && std::abs(prev) <= 3 && std::abs(next) <= 3;
        out[4 * i + 1] = i == main ? NS_ACCENT : light ? NS_PASSING : NS_REGULAR;
        const double db = 0.88 * arc + (i == main ? 0.74 : 0.) -
                          (light ? (prev == 0 || next == 0 ? 0.30 : 0.60) : 0.) -
                          (i == stop - 1 && main != i ? 0.24 : 0.);
        out[4 * i + 2] = static_cast<int32_t>(std::lround(100 * db));
        const double weight = std::sqrt(line.span(i));
        mass += weight;
        amount += weight * out[4 * i + 2];
    }
    // 原谱强弱较大时保留作者的对比。每句按时值加权居中，限制极端变化。
    const double depth = std::clamp(1.1 - 0.018 * (hi - lo), 0.42, 1.);
    for (int i = from; i < stop; i++) {
        const double change = (out[4 * i + 2] - amount / mass) * depth;
        out[4 * i + 2] = static_cast<int32_t>(std::lround(std::clamp(change, -145., 135.)));
    }
}
} // namespace
int ns_phrasing(int abi, int beat_us, const int32_t *notes, int count, int32_t *result) {
    if (abi != NS_PHRASE_ABI || !notes || !result || notes == result || beat_us < 150000 ||
        beat_us > 2000000 || count < 1 || count > 8000)
        return 0;
    Line line{notes, beat_us * 0.001};
    int previous = 0;
    for (int i = 0; i < count; i++) {
        if (line.start(i) < previous || line.start(i) > 360000 || line.end(i) < line.start(i) + 30 ||
            line.end(i) > 360000 || line.midi(i) < 21 || line.midi(i) > 108 || line.touch(i) < 1 ||
            line.touch(i) > 127)
            return 0;
        previous = line.end(i);
    }
    int id = 0;
    for (int from = 0; from < count;) {
        int stop = line.next(from, count);
        shape(line, from, stop, id++, result);
        from = stop;
    }
    return 1;
}
