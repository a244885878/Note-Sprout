#include "phrase.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>

namespace notesprout {
namespace {

// 短时功率先转成相对 dB。同一句内用元音响度的上四分位，避开清辅音和偶发峰值。
class Envelope {
    const std::size_t samples;
    const int rate;
    std::vector<double> energy;

    // 32 位平台上 22.05 kHz 录音超过约 195 秒时，毫秒数乘采样率会溢出。
    std::size_t frame(std::size_t ms) const {
        const auto at = static_cast<std::uint64_t>(ms) * rate / 1000;
        return static_cast<std::size_t>(std::min<std::uint64_t>(at, samples));
    }

public:
    Envelope(const std::vector<float>& voice, int sampleRate)
        : samples(voice.size()), rate(sampleRate) {
        // 查询边界都是整数毫秒。仍逐样本按原顺序累加，只保存边界处的前缀和。
        const auto ms = static_cast<std::size_t>((samples * 1000ULL + rate - 1) / rate);
        energy.resize(ms + 1);
        double low = 0, sum = 0;
        const double alpha = 1 - std::exp(-315. / rate);
        std::size_t i = 0;
        for (std::size_t t = 1; t <= ms; ++t) {
            const auto end = frame(t);
            for (; i < end; ++i) {
                const double x = voice[i];
                low += alpha * (x - low);
                sum += (x - low) * (x - low);
            }
            energy[t] = sum;
        }
    }

    double db(int start, int end) const {
        const auto index = [&](int ms) {
            return std::min(energy.size() - 1, static_cast<std::size_t>(std::max(0, ms)));
        };
        const auto a = index(start), b = index(end);
        // 每毫秒实际包含的帧数并不固定，最后一段还可能不足一毫秒。
        if (b <= a) return -100;
        return 10 * std::log10(1e-10 + (energy[b] - energy[a]) / (frame(b) - frame(a)));
    }

    double vowel(Note n) const {
        std::vector<double> frames;
        for (int t = n.start; t + 20 <= n.end; t += 10) frames.push_back(db(t, t + 20));
        if (frames.empty()) return -100;
        auto q = frames.begin() + 3 * frames.size() / 4;
        std::nth_element(frames.begin(), q, frames.end());
        return *q;
    }

    double dip(Note a, Note b, double reference) const {
        double level = reference;
        for (int t = a.end - 20; t <= b.start; t += 5)
            level = std::min(level, db(t, t + 20));
        return reference - level;
    }
};

// 求每个字头相对本句的增益差。先对齐相邻两次真实琴声与人声的强弱差，
// 再用最小二乘约束改动幅度。矩阵只含相邻两键的耦合，按乐句线性求解。
void balance(std::vector<Note>& notes, const std::vector<double>& attack, int begin, int end) {
    const int count = end - begin;
    if (count < 2) return;
    std::vector<double> diagonal(count, 1.), edge(count), db(count);
    for (int j = 1; j < count; ++j) {
        const int i = begin + j;
        const auto& left = notes[i - 1];
        const auto& right = notes[i];
        if (std::min(left.pianoLevel, right.pianoLevel) < -5500 ||
            std::min(attack[i], attack[i - 1]) < -45) continue;
        const double vocal = attack[i] - attack[i - 1];
        const double piano = (right.pianoLevel - left.pianoLevel) / 100.;
        // 不把爆破音、嘶声或底噪造成的大幅电平跳变照搬到琴键上。
        const double difference = std::clamp(vocal - piano, -3., 3.);
        const double w = (left.key == right.key ? 1.5 : 1.) *
                         std::clamp((right.start - left.start) / 150., .3, 1.);
        diagonal[j] += w;
        diagonal[j - 1] += w;
        edge[j] = -w;
        db[j - 1] -= w * difference;
        db[j] += w * difference;
    }
    for (int j = 1; j < count; ++j) {
        const double ratio = edge[j] / diagonal[j - 1];
        diagonal[j] -= ratio * edge[j];
        db[j] -= ratio * db[j - 1];
    }
    for (int j = count - 1; j >= 0; --j) {
        if (j + 1 < count) db[j] -= edge[j + 1] * db[j + 1];
        db[j] /= diagonal[j];
        auto& n = notes[begin + j];
        const int delta = static_cast<int>(std::round(5. * db[j]));
        n.velocity = std::clamp(n.velocity + std::clamp(delta, -10, 10), 1, 127);
    }
}
}  // namespace

void shapePhrase(const std::vector<float>& voice, int sampleRate, std::vector<Note>& notes) {
    if (notes.empty() || voice.empty() || sampleRate < 8000) return;
    const Envelope envelope(voice, sampleRate);
    std::vector<double> level, attack;
    for (const auto& n : notes) {
        level.push_back(envelope.vowel(n));
        attack.push_back(envelope.db(n.start + 15, std::min(n.start + 140, n.end - 5)));
    }
    int begin = 0;
    const int count = static_cast<int>(notes.size());
    for (int i = 1; i < count; ++i) {
        auto& prev = notes[i - 1];
        const auto& next = notes[i];
        const int gap = next.start - prev.end;
        const double reference = std::min(level[i - 1], level[i]);
        const double dip = gap <= 160 && reference > -50
            ? envelope.dip(prev, next, reference) : 100.;
        if (reference <= -50 || gap > 160 || dip >= 18) {
            balance(notes, attack, begin, i);
            begin = i;
        } else if (gap > 0 && gap <= 80 && dip < 6 && prev.key != next.key &&
                   std::abs(prev.key - next.key) <= 5) {
            prev.end = next.start;
        }
    }
    balance(notes, attack, begin, count);
}

}  // namespace notesprout
