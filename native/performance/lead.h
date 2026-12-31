#pragma once
#include "audio.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <vector>

namespace piano {
struct Sample;
}
namespace lead {
// 60 毫秒分析窗至少容纳约四个基音周期。更低的采样沿用原校音。
constexpr double minLineHz = 65;
// 循环内只改变读样位置，不改变走时或循环长度，跳转无需重算已走过的圈数。
struct LoopTuning {
    struct Knot {
        double offset, slope;
    };
    std::vector<Knot> points;
    double scale = 0;
    void prepare(const int16_t *data, int length, double hz);
    double read(double phase, int loop, int frames) const {
        const double pos = (phase - loop) * scale;
        const auto i = std::min(static_cast<std::size_t>(pos), points.size() - 2);
        const auto &left = points[i];
        const auto x = pos - i;
        const auto drift =
            left.offset + x * (left.slope + .5 * x * (points[i + 1].slope - left.slope));
        return std::clamp(phase + drift, double(loop), frames - 1.e-7);
    }
};

void stabilize(piano::Sample &result, std::vector<int16_t> &aligned, const int16_t *pcm, int frames,
               int loop, double hz, const double *pairs, int count);

// 琴槌、拨弦的柔和起音，和原声保持相位一致。只在注册采样时计算。
struct Attack {
    static constexpr int length = 24 * 140;
    std::vector<int16_t> soft;
    void prepare(const int16_t *data, int frames, int channels, int loop, double hz);
};

// 24 kHz 采样每 5 ms 一个点。立体声两边共用余量，控制线程合并同一音的不同音头。
struct PeakMap {
    static constexpr int hop = 120;
    std::vector<float> peaks;
    void include(const std::vector<int16_t> &pcm, int channels, int loop = 0,
                 bool interleaved = false, std::vector<float> *observed = nullptr);
    float at(double phase) const {
        const auto position = phase / hop;
        const auto i = static_cast<std::size_t>(position);
        if (i + 1 >= peaks.size())
            return 0;
        return peaks[i] + static_cast<float>(position - i) * (peaks[i + 1] - peaks[i]);
    }
};

// 每 100 ms 一个点，时间由录音本身决定。超过 1.6 秒不再增加补偿。
struct Response {
    static constexpr int last = 16;
    std::array<float, last + 1> level{}, masked{}, held{}, lossDb{};
    double heldPeak = 0;
    int onset = 0;
    float strikeLift = 0;
    // 起音后 480 ms 内的累计功率，每 5 ms 一个点，已计入持续音包络。
    static constexpr int block = 120, blocks = 96;
    std::array<float, blocks + 1> opening{};
    void measure(const int16_t *samples, int frames, int channels, int loop,
                 const std::vector<float> &peaks);
    double lineGain(double entry, double ratio, double seconds) const;
    static constexpr int hop = 240;
    std::vector<float> body;
    float bodyGain(double phase) const {
        const auto position = phase / hop;
        const auto i = static_cast<int>(position);
        return body[i] + static_cast<float>(position - i) * (body[i + 1] - body[i]);
    }

  private:
    void measureBody(const int16_t *pcm, int frames, int loop, double head,
                     const std::vector<float> &peaks);
    void measureOpening(const int16_t *samples, int frames, int channels, double head);
};

// 只给无循环、基音稳定的单声道敲击采样制作示范余振。原录音仍供手弹和伴奏使用。
std::vector<int16_t> resonance(const int16_t *pcm, int frames, double hz, double rms,
                               const Response &response);

// 控制线程把原唱曲线转换为速率与线性增益，随指令复制。音频线程不持有
// 脚本缓冲区，也不用在每个采样点分配内存或做指数运算。
struct Motion {
    static constexpr int last = NS_LINE_POINTS - 1;
    std::array<float, NS_LINE_POINTS> rate{}, gain{};
    float peak = 1;
    bool set(const float *pairs, int length);
    bool damp(const float *db, int length, const Response &response, double support,
              double seconds, double ratio);
    bool active() const {
        return rate[0] > 0;
    }
    double integral(double progress) const;
    static double at(const std::array<float, NS_LINE_POINTS> &values, double position) {
        const double p = std::min(1., position) * last;
        const int i = std::min(last - 1, static_cast<int>(p));
        return values[i] + (values[i + 1] - values[i]) * (p - i);
    }
};

// 收声由控制线程准备。起点相对谱面终点，最后的制音时间另计。
struct Breath {
    double frames = 0, ramp = 0;
    float reduction = 0, remaining = 1;
    bool set(double seconds, double db, unsigned rate);
    // 同步缩放剩余时值和收声区间，变速第一帧的音量与原曲线连续。
    void retime(uint64_t oldLength, uint64_t length) {
        if (!oldLength || !length) {
            frames = 0;
            return;
        }
        const auto scale = static_cast<double>(length) / oldLength;
        frames *= scale;
        ramp *= scale;
    }
    float next(uint64_t left) {
        if (left < frames) {
            const float x = std::min(1.f, static_cast<float>((frames - left) / ramp));
            remaining = std::min(remaining, 1 - reduction * x * x * (3 - 2 * x));
        }
        return remaining;
    }
};

// 只有默认的乐队示范主奏会带包络。按演奏轨准时起落，制音在交界两侧平滑展开。
struct Envelope {
    const Response *source = nullptr;
    double position = 0, step = 0;
    uint64_t tail = 0, span = 0;
    float soft = 0, support = 0, remaining = 1;
    void begin(const Response &response, ns_contour shape, unsigned rate, double phase, double advance);
    uint64_t age = 0, attack = 0;
    float endChange = 0, opening = 0, relax = 0;
    double progress = 0, increment = 0, ratio = 1;
    float unshaped = 1;
    Motion motion;
    Breath breath;
    void connect(const Response &response, ns_line line, unsigned rate, double phase, double advance,
                 uint64_t offset, uint64_t length);
    void follow(uint64_t offset, uint64_t length) {
        progress = static_cast<double>(offset) / std::max<uint64_t>(1, offset + length);
        retime(length);
    }
    // 变速只改变剩余强弱曲线的斜率，当前振幅和起音进度保持不变。
    void retime(uint64_t length) {
        if (attack || motion.active())
            increment = (1 - progress) / std::max<uint64_t>(1, length);
    }
    static float ease(float x) {
        return x * x * (3 - 2 * x);
    }
    float next(uint64_t now, uint64_t end, double phase) {
        const int i = static_cast<int>(position);
        const auto point = [&](int n) {
            if (attack)
                return source->held[n];
            return source->level[n] + support * (source->masked[n] - source->level[n]);
        };
        float gain = point(i);
        if (i < Response::last)
            gain += static_cast<float>(position - i) * (point(i + 1) - gain);
        if (i == 0) {
            gain *= 1 - soft * static_cast<float>((1 - position) * (1 - position));
            // 保留开头 8 ms 的金属瞬态，基音站稳前补足慢起的簧片。按录音位置计算，跳转不重触发。
            if (source->strikeLift > 0 && position > .08 && position < .56) {
                const auto mix = std::min({1., (position - .08) / .12, (.56 - position) / .22});
                gain *= 1 + source->strikeLift * ease(static_cast<float>(mix));
            }
        }
        // 字头维持 120 ms，再用 120 ms 交给原录音的稳定段。跨循环按实际采样位置查询。
        if (attack && (opening || !source->body.empty())) {
            const auto head = ease(std::clamp(2.f - age * relax, 0.f, 1.f));
            const auto body = source->body.empty() ? gain : source->bodyGain(phase);
            gain = gain * (1 + opening) * head + body * (1 - head);
        }
        // 恢复动态时不能把弱起、句内渐弱和换气抵消掉。
        unshaped = gain;
        if (motion.active()) {
            gain *= static_cast<float>(Motion::at(motion.gain, progress));
            // 以采样区间中点积分。变速只改变时间推进速度，不重置相位。
            if (attack)
                ratio = Motion::at(motion.rate, progress + increment * .5);
            else
                progress = std::min(1., progress + increment);
        }
        position = std::min<double>(Response::last, position + step * ratio);
        if (breath.reduction)
            gain *= breath.next(end > now + tail ? end - now - tail : 0);
        if (now + span > end) {
            const float ratio = static_cast<float>(end - now) / span;
            remaining = std::min(remaining, ease(ratio));
        }
        if (!attack)
            return gain * remaining;

        // 单声部内按功率交接，短暂重叠不叠加出两份满幅琴声。渐弱只读原谱的大致走向。
        const float fade = age >= attack ? 1.f : ease(static_cast<float>(age) / attack);
        const float contour = ease(std::clamp((static_cast<float>(progress) - .23f) / .7f, 0.f, 1.f));
        progress = std::min(1., progress + increment);
        ++age;
        return gain * std::sqrt(fade * remaining) * (1 + endChange * contour);
    }
};
} // namespace lead
