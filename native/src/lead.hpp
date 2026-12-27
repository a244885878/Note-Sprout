#pragma once

#include "phrase.hpp"

#include <algorithm>
#include <cmath>

namespace notesprout::lead {

// 复听疑似被和声抢走的字。两边的旋律及起音相对位置都要重复，
// 允许另一遍多唱一个经过音。只使用当前录音，不推断未唱出的音。
inline bool sameLine(const std::vector<Note>& notes, int i, int j, bool extend) {
    const int size = static_cast<int>(notes.size());
    const auto at = [&](int p, int q) {
        return std::abs((notes[p].start - notes[i].start) - (notes[q].start - notes[j].start));
    };
    bool enough = !extend;
    for (const int d : {-1, 1}) {
        if (notes[i + d].key != notes[j + d].key || at(i + d, j + d) > 160) return false;
        const auto match = [&](int k) {
            return k >= 0 && k < size && notes[i + 2 * d].key == notes[k].key &&
                   at(i + 2 * d, k) <= 185;
        };
        const int second = match(j + 2 * d) ? 2 : 3;
        if (second == 3 && !match(j + 3 * d)) return false;
        // 短伴奏型可能反复出现。孤立高音还要在四个近邻之外对上另一个音，
        // 跳过经过音后，已用过的参照不能在下一次匹配重复计数。
        if (enough) continue;
        for (int k = 3; k <= 4 && !enough; ++k) {
            const int p = i + k * d;
            if (p < 0 || p >= size || std::abs(notes[p].start - notes[i].start) > 1600) break;
            for (int r = second + 1; r <= 5; ++r) {
                const int q = j + r * d;
                if (q < 0 || q >= size) break;
                if (notes[p].key == notes[q].key && at(p, q) <= 90) {
                    enough = true;
                    break;
                }
            }
        }
    }
    return enough;
}

// 用相同的窗长扫描两个候选音的基音和上方两条谐波。滑过的中间音、
// 纯正弦、只有高次谐波的低声部都不能凭单个谱峰换键。
struct Peak {
    double base = 0, second = 0, third = 0;
    double strength() const { return base + .5 * second + .35 * third; }
};

inline Peak estimate(const std::vector<double>& signal, int rate, int key) {
    Peak best;
    for (int step = -2; step <= 2; ++step) {
        const double hz = 440. * std::exp2((key - 69 + .24 * step) / 12.);
        const auto power = [&](int h) {
            if (hz * h > .46 * rate) return 0.;
            const double coeff = 2 * std::cos(6.283185307179586 * hz * h / rate);
            double a = 0., b = 0.;
            for (const double x : signal) {
                const double next = x + coeff * a - b;
                b = a;
                a = next;
            }
            return std::max(0., a * a + b * b - coeff * a * b);
        };
        const Peak p{power(1), power(2), power(3)};
        if (p.strength() > best.strength()) best = p;
    }
    return best;
}

inline bool present(const std::vector<float>& voice, int rate, const Note& note,
                    int key, bool competing, int references = 0) {
    const int width = rate * 80 / 1000;
    const int count = std::clamp((note.end - note.start - 80) / 25 + 1, 4, 11);
    std::vector<double> window(width), signal(width);
    for (int i = 0; i < width; ++i)
        window[i] = (1 - std::cos(6.283185307179586 * i / (width - 1))) * (2. / (width - 1));
    int supported = 0, opposed = 0;
    // 只有三次以上独立参照、两侧都大跳时，才允许从高声部回看主线。
    const bool lower = competing && key == note.key - 12;
    int oddFrames = 0, longest = 0, onsetFrames = 0;
    for (int t = 0; t < count; ++t) {
        const double time = note.start + (note.end - note.start - 80.) * t / (count - 1);
        const int start = static_cast<int>(std::round(time * rate / 1000));
        if (start < 0 || start + width > static_cast<int>(voice.size())) return false;
        double energy = 0;
        for (int i = 0; i < width; ++i) {
            const double v = voice[start + i];
            signal[i] = v * window[i];
            energy += v * v;
        }
        const auto p = estimate(signal, rate, key);
        const auto original = competing ? estimate(signal, rate, note.key) : Peak{};
        if (lower) {
            // 低声部的二次泛音会与高声部基音重合。除了基音，还要求
            // 连续多窗中能听到低声部独有的三次泛音。高音自身有明显
            // 谐波时按真实的两个声部保留，不把一次短滑音当成整颗低音。
            const bool odd = p.base > std::max(.00006, .1 * original.base) &&
                             p.third > std::max(.00001, .025 * original.base) &&
                             (p.base + p.third) * width > .035 * energy &&
                             p.second > .15 * p.base;
            oddFrames = odd ? oddFrames + 1 : 0;
            longest = std::max(longest, oddFrames);
            // 两个相邻的 80 ms 窗会听到同一段短和声。只有这两个窗
            // 从字头就支持低音、高音基频又不占主导时，才算低音起声。
            // 窗权重之和为 2，匹配正弦的均方值约为 base / 2。
            if (t == onsetFrames && odd && original.base * width < energy)
                ++onsetFrames;
            if (original.second + original.third > .12 * original.base) ++opposed;
            continue;
        }
        const bool higher = key == note.key + 12;
        // 只有一处短句参照时更保守。低八度的奇次分音达到上声部功率的
        // 2% 就视为两人同唱，避免把较弱、但实际存在的低音整体抬高。
        const double bassLimit = references == 1 ? .02 : .055;
        // 多遍复唱都指向同一低声部时，基音可以只略强，但合计功率须更突出。
        const bool supportedBelow = references >= 3 && key < note.key &&
                                    p.strength() > 2 * original.strength();
        const bool hasBass = higher && original.base + original.third > bassLimit * p.strength();
        if (!hasBass && p.base > .00006 && p.base > (supportedBelow ? 1.2 : 1.65) * original.base &&
            p.second + p.third > .04 * p.base && p.strength() * width > .16 * energy &&
            p.strength() > (higher ? 1.1 : 1.85) * original.strength()) ++supported;
        if (hasBass || original.strength() > 1.5 * p.strength()) ++opposed;
    }
    if (lower)
        return references >= 3 && (longest >= 3 || onsetFrames >= 2) &&
               longest >= count * .33 && opposed <= count * .15;
    return supported >= count * .61 && opposed <= count * .15;
}

// 单个短句只有一处参照时，至少连续五个音的音高走向和节奏吻合，
// 两侧有旋律变化。不跨换气借用邻句，长同音的偶合也不算。
inline bool longerLine(const std::vector<Note>& notes, int i, int j, int count) {
    if (notes[i - 1].key == notes[i + count].key) return false;
    const auto joined = [&](int k) { return notes[k].start - notes[k - 1].end <= 110; };
    for (int k = j; k <= j + count; ++k)
        if (!joined(k)) return false;
    const int size = static_cast<int>(notes.size());
    const int shift = notes[j].start - notes[i].start;
    int length = count + 2;
    for (const int k : {-2, count + 1}) {
        if (std::min(i, j) + k < 0 || std::max(i, j) + k >= size) continue;
        const auto& a = notes[i + k];
        const auto& b = notes[j + k];
        const int edge = k < 0 ? -1 : k;
        if (a.key == b.key && std::abs(b.start - a.start - shift) <= 90 &&
            std::min(a.end - a.start, b.end - b.start) >= 115 &&
            joined(i + edge) && joined(j + edge)) ++length;
    }
    return length >= 5;
}

// 只有回到同一音区的局部跌落才检查。要有同一句的另一遍作参照，
// 且本次每个音都有明确的上方基音，避开有明显低八度基音或三次谐波的片段。
inline bool dropped(const std::vector<float>& voice, int rate, const std::vector<Note>& notes,
                    int i, int count, std::vector<int>& references) {
    const auto& first = notes[i];
    if (first.key + 12 > 108 || notes[i + count-1].end - first.start > 1750) return false;
    for (int k = 0; k < count; ++k) {
        const auto& n = notes[i + k];
        if (n.end - n.start < 135 || n.key + 12 > 108 || n.start - notes[i + k-1].end > 110 ||
            (k && std::abs(n.key - notes[i + k-1].key) > 4)) return false;
    }
    const auto& next = notes[i + count];
    if (next.start - notes[i + count-1].end > 110 ||
        std::abs(notes[i - 1].key - first.key - 12) > 4 ||
        std::abs(next.key - notes[i + count-1].key - 12) > 4) return false;
    int repeats = 0, last = -4000;
    bool extended = false;
    for (int j = 1; j + count < static_cast<int>(notes.size()); ++j) {
        const int shift = notes[j].start - first.start;
        if (std::abs(shift) < 4000 || notes[j].key != first.key + 12) continue;
        bool matches = true;
        for (int k = -1; k <= count; ++k) {
            const auto& p = notes[i + k];
            const auto& q = notes[j + k];
            if (q.key != p.key + (k < 0 || k == count ? 0 : 12) ||
                std::abs(q.start - p.start - shift) > 90) {
                matches = false;
                break;
            }
        }
        if (!matches || notes[j].start - last < 4000) continue;
        // 另一遍谱面也可能误认八度。参考段每个音都必须在录音里唱出，
        // 且不是低八度的二次谐波。静音或两声部并存时不投票。
        for (int k = j; k < j + count; ++k) {
            if (references[k] == -1) {
                auto lower = notes[k];
                lower.key -= 12;
                references[k] = lower.end - lower.start >= 130 &&
                                present(voice, rate, lower, notes[k].key, true);
            }
            if (!references[k]) {
                matches = false;
                break;
            }
        }
        if (!matches) continue;
        last = notes[j].start;
        if (++repeats >= 2) break;
        if (count < 3) extended = longerLine(notes, i, j, count);
    }
    const bool oneShortTake = repeats == 1 && count < 3;
    if (!repeats || (oneShortTake && !extended)) return false;
    for (int k = 0; k < count; ++k) {
        const auto& n = notes[i + k];
        if (!present(voice, rate, n, n.key + 12, true, oneShortTake ? 1 : 0)) return false;
    }
    return true;
}

inline void review(const std::vector<float>& voice, int rate, const std::vector<Note>& input,
                   std::vector<Note>& notes) {
    const int size = static_cast<int>(notes.size());
    if (size < 5 || input.size() != notes.size() || rate < 8000 || voice.empty()) return;
    std::vector<int> references(size, -1);
    for (int i = 1; i + 1 < size; ++i) {
        if (input[i - 1].key - input[i].key < 8) continue;
        for (int count = 1; count <= 4 && i + count < size; ++count) {
            if (!dropped(voice, rate, input, i, count, references)) continue;
            for (int j = 0; j < count; ++j) notes[i + j].key = input[i + j].key + 12;
            break;
        }
    }
    // 各参考音只测一次。匹配始终读同一个快照，不能用刚修过的键佐证下一键。
    std::vector<int> observed(size, -1);
    for (int i = 2; i + 2 < size; ++i) {
        const auto& n = input[i];
        const auto& left = input[i - 1];
        const auto& right = input[i + 1];
        const int duration = n.end - n.start;
        const auto jump = [&](int key) {
            return std::max(std::abs(left.key - key), std::abs(right.key - key));
        };
        if (notes[i].key != n.key || duration < 165 || n.start - left.end > 130 ||
            right.start - n.end > 130 || jump(n.key) < 5) continue;
        const bool peak = n.key - std::max(left.key, right.key) >= 7 &&
                          n.start - left.end <= 70 && right.start - n.end <= 70;
        int candidate = 0, votes = 0, last = -4000;
        for (int j = 2; j + 2 < size; ++j) {
            const auto& ref = input[j];
            const int difference = std::abs(ref.key - n.key);
            const bool octave = peak && ref.key == n.key - 12;
            if (std::abs(ref.start - n.start) < 4000 || ref.end - ref.start < 130 ||
                std::abs((ref.end - ref.start) - duration) > std::max(120, duration / 2) ||
                (difference && (difference < 3 || (difference > 5 && !octave) || jump(ref.key) > 4 ||
                                jump(ref.key) + 2 > jump(n.key))) ||
                !sameLine(input, i, j, peak && difference)) continue;
            // 若另一次也有可信的原键，或参考唱法不一致，保留当前唱法。
            if (observed[j] == -1) observed[j] = present(voice, rate, ref, ref.key, false);
            if (!observed[j]) continue;
            if (!difference || (candidate && candidate != ref.key)) {
                votes = 0;
                break;
            }
            candidate = ref.key;
            if (ref.start - last >= 4000) {
                last = ref.start;
                ++votes;
            }
        }
        if (votes >= 2 && present(voice, rate, n, candidate, true, peak ? votes : 0))
            notes[i].key = candidate;
    }
}
}  // namespace notesprout::lead
