#pragma once

#include "phrase.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>

namespace notesprout {

// 网页按原速毫秒定位每个交界。每次只移动相邻的抬指和落键，
// 后续交界仍以原始录音为坐标，不把前面的偏移累加到句尾。
class Articulation {
    const std::vector<float>& voice;
    const int rate;
    std::vector<double> power;

    int sample(int ms) const {
        return static_cast<int>(std::clamp<std::int64_t>(
            static_cast<std::int64_t>(ms) * rate / 1000, 0, voice.size()));
    }

    // 元音主体比高频齿音和低频分轨残留更能代表收声。22 ms 窗口内积累多个周期。
    double db(int t) const {
        const int a = std::max(t - 11, 0);
        const int b = std::min(t + 11, static_cast<int>(power.size()) - 1);
        if (a >= b) return -100;
        return 10 * std::log10(1e-10 + (power[b] - power[a]) / (sample(b) - sample(a)));
    }

    // 只比较相邻两个候选音的周期吻合度。不在这里选键或拆字。
    double match(int t, int key) const {
        const double period = rate / (440. * std::exp2((key - 69) / 12.));
        const int lag = static_cast<int>(std::round(period));
        const int a = sample(t - 15) - lag / 2, b = sample(t + 15) - lag / 2;
        if (a < 0 || b + lag > static_cast<int>(voice.size())) return 0;
        double xy = 0, energy = 1e-8;
        for (int i = a; i < b; i += 2) {
            double x = voice[i], y = voice[i + lag];
            xy += x * y;
            energy += x * x + y * y;
        }
        return 2 * xy / energy;
    }

    int glide(const Note& left, const Note& right) const {
        const int step = std::abs(left.key - right.key);
        if (step < 1 || step > 7) return 0;
        // 左右两边都须有明确优势，遇到回摆或同时发声就保留原谱。
        int from = -100, to = 100;
        for (int offset = -50; offset <= 50; offset += 5) {
            const double l = match(right.start + offset, left.key);
            const double r = match(right.start + offset, right.key);
            if (l > .64 && l > r + .1) from = offset;
            if (r > .64 && r > l + .1 && to == 100) to = offset;
        }
        if (from <= -100 || to >= 100 || to <= from || to - from > 50) return 0;
        return std::clamp(static_cast<int>(std::round(.35 * (from + to))), -24, 24);
    }

public:
    Articulation(const std::vector<float>& pcm, int sampleRate) : voice(pcm), rate(sampleRate) {
        const auto ms = static_cast<int>((voice.size() * 1000ULL + rate - 1) / rate);
        power.resize(ms + 1);
        double low = 0, mid = 0, sum = 0;
        const double highPass = 1 - std::exp(-502. / rate);
        const double lowPass = 1 - std::exp(-10053. / rate);
        int i = 0;
        for (int t = 1; t <= ms; ++t) {
            const int end = sample(t);
            for (; i < end; ++i) {
                low += highPass * (voice[i] - low);
                mid += lowPass * (voice[i] - low - mid);
                sum += mid * mid;
            }
            power[t] = sum;
        }
    }

    void boundary(Note& left, Note& right) const {
        const int start = right.start;
        const int gap = start - left.end;
        const int duration = std::min(right.end - start, left.end - left.start);
        if (gap > 155 || duration < 80) return;
        const bool repeat = left.key == right.key;
        double before = -100, after = -100;
        for (int t = std::max(left.start + 12, left.end - 108); t <= left.end - 27; t += 5)
            before = std::max(before, db(t));
        for (int t = start + 18; t <= std::min(right.end - 12, start + 90); t += 5)
            after = std::max(after, db(t));
        if (std::min(before, after) < -41) return;
        int low = start;
        double floor = db(start);
        for (int t = std::max(left.start + 30, left.end - 78); t <= start + 32; t += 2) {
            const double value = db(t);
            if (value < floor) {
                low = t;
                floor = value;
            }
        }
        const double depth = std::min(before, after) - floor;
        int shift = 0;
        int quiet = 0;
        const int pitch = !gap && duration >= 110 ? glide(left, right) : 0;
        // 在元音重新抬头前为槌击留出 8 ms。浅凹口少移动，连滑时优先相信音高。
        if (depth > 4) {
            int rise = low, fall = low;
            while (rise < start + 65 && db(rise) < after - 5.) ++rise;
            while (fall > left.start + 30 && fall > low - 100 && db(fall) < before - 5.) --fall;
            const int target = rise - start - 8;
            if (std::abs(target) < 50) {
                const double confidence = std::clamp((depth - 4) / 6., 0., 1.);
                shift = static_cast<int>(std::round(confidence * target * .78));
                quiet = std::min(rise - fall, start + shift - fall);
            }
        }
        if (pitch) shift = depth < 5 ? pitch : static_cast<int>(std::round(.6 * pitch + .4 * shift));
        const int limit = std::min(20, duration / 7);
        shift = std::clamp(shift, -limit, limit);
        right.start += shift;
        // 几十毫秒的清辅音只需要短抬指。原有换气完整保留。
        const int lift = repeat ? std::clamp(static_cast<int>(depth * .65 + 7), 7, 14) : 0;
        const int release = std::clamp(std::max(lift, quiet / 6), 0, 17);
        left.end = std::max(left.start + 30, right.start - std::max(release, gap));
    }
};

inline void articulate(const std::vector<float>& voice, int sampleRate, std::vector<Note>& notes) {
    if (notes.size() < 2 || voice.empty() || sampleRate < 8000) return;
    const Articulation envelope(voice, sampleRate);
    for (std::size_t i = 1; i < notes.size(); ++i) envelope.boundary(notes[i - 1], notes[i]);
}
}  // namespace notesprout
