#include "audio.h"
#include "resample.h"
#include "tap.h"
#include "lead.h"
#include <memory>
#include "../instruments/piano.h"
#include "../instruments/pluck.h"
#include "../instruments/strings.h"
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <list>
#include <utility>
#include <vector>

namespace {
struct Zone {
    std::vector<int16_t> samples;
    int frames, channels, loop;
    double hz;
    piano::Sample sample;
    piano::Sample voiced{};
    std::vector<int16_t> aligned{};
    lead::LoopTuning tuning{};
    lead::Response response{};
    lead::PeakMap peaks{};
    lead::Attack touch{};
    std::vector<int16_t> ring{};
    bool isPiano = false;
    int pluck = 0;
    double strength = 0, rms = 0, peak = 0, attack = 0;
    // 在注册采样的控制线程上测量起音的前 200 毫秒。声道按平面排列。
    void measure(const std::vector<float> &observed = {}) {
        const int count = std::min(4800, frames);
        double energy = 0, early = 0;
        for (int ch = 0; ch < channels; ++ch) {
            for (int i = 0; i < count; ++i) {
                const double x = samples[ch * frames + i] / 32768.;
                strength = std::max(strength, std::abs(x));
                energy += x * x;
                if (i < count / 2)
                    early += x * x;
            }
        }
        rms = std::sqrt(energy / (channels * count));
        attack = std::sqrt(early / (channels * (count / 2)));
        const auto estimate = [&](int size, float high) {
            const int repeat = size == frames ? loop : 0;
            float value = high;
            for (int ch = 0; ch < channels; ++ch) {
                const auto *data = samples.data() + ch * frames;
                value = std::max(value, sampling::reconstructedPeak(data, size, repeat, 0, size, high));
            }
            return value;
        };
        // 弓弦和管乐可能在起音之后才达到峰值，保留渐强空间。
        if (observed.empty()) {
            // 本地扩展没有逐窗增益图，加载时直接复核整段采样间的峰值。
            int maximum = 0;
            for (const auto s : samples)
                maximum = std::max(maximum, std::abs(int(s)));
            peak = estimate(frames, maximum / 32768.f);
        } else
            peak = *std::max_element(observed.begin(), observed.end());
        // 起奏只看前 200 ms，不把后面的渐强用于限制前面的弱起。
        strength = estimate(count, static_cast<float>(strength));
    }
    double demoLevel(double level, double target, double seconds, bool sustained, bool struck) const {
        if (target <= 0 || rms < 1e-6)
            return level;
        // 弱起的短音可能在渐强前就已松键。只补偿缺少的起音能量，最多约 3 dB。
        const double shortfall = std::clamp(1. - seconds / .25, 0., 1.);
        const double lift = 1. + shortfall * std::clamp(1. - attack / rms, 0., .4);
        const double gain = std::max(level, target / rms);
        // 慢起音的高峰已经被稳定段包络收住，原先按未处理峰值限定的最大补偿相应折算。
        if (sustained) {
            // 循环段按实际峰值校准后，弱起的慢弓可使用至多两倍余量，仍受目标与峰值约束。
            const auto ceiling = response.heldPeak;
            const auto room = std::clamp(peak / ceiling, 1., response.body.empty() ? 1.5 : 2.);
            return std::min({gain, level * 12. * room, .8 / ceiling});
        }
        // 示范中的拨弦和敲击后续另有制音。保留瞬态余量，不让相邻字头
        // 一起卡在同一个峰值。手弹、钢琴和独立的对照组维持原有上限。
        const double limit = struck && !isPiano ? .7 : .58;
        return std::min({gain * lift, level * 12. * lift, limit / strength, .8 * lift / peak});
    }
};
struct Track {
    std::vector<int16_t> data;
    uint64_t revision;
    lead::PeakMap peaks{};
};
constexpr int local = 65536;
constexpr uint64_t maxBytes = 128ull * 1024 * 1024;
struct Bank {
    std::vector<Zone> entries;
    uint64_t bytes = 0, revision = 0;
    bool keyUp = false;
    std::array<int, 128> releaseIndex{};
    bool prepareReleases() {
        releaseIndex.fill(-1);
        std::array<int, 128> distance{};
        distance.fill(3);
        for (size_t i = 0; i < entries.size(); ++i) {
            const auto &z = entries[i];
            const int key = static_cast<int>(std::round(69 + 12 * std::log2(z.hz / 440)));
            if (key < 21 || key > 108 || z.frames > 8400 || !distance[key])
                return false;
            for (int midi = key - 2; midi <= key + 2; ++midi) {
                const int d = std::abs(midi - key);
                if (d < distance[midi] || (d == distance[midi] && midi > key)) {
                    releaseIndex[midi] = static_cast<int>(i);
                    distance[midi] = d;
                }
            }
        }
        return !entries.empty();
    }
};
struct Message {
    ns_command command;
    const Track *track = nullptr;
    const Bank *bank = nullptr;
    float tailDepth = -1;
    bool band = false;
    float leadRms = 0;
    capture::Tap *start = nullptr;
    bool stop = false;
    ns_contour shape{};
    ns_line line{};
    lead::Motion motion{};
    lead::Breath breath{};
    float warmth = 0;
    pluck::History guitar{};
};
struct KeyUp {
    const Zone *sample = nullptr;
    double phase = 0, step = 0;
    float level = 0, stop = 0;
    const sampling::Filter *filter = nullptr;
};
struct Voice {
    uint32_t id = 0;
    int zone;
    bool hand, sustained;
    uint64_t start, end;
    double phase, step;
    double level;
    float gain, fade;
    piano::Sustain sustain;
    const Bank *bank = nullptr;
    KeyUp release;
    piano::Damper damper;
    bool coupled = false;
    pluck::Voice pluck;
    lead::Envelope envelope{};
    bool band = false;
    float warmth = 0;
    float recovery = 1, ceiling = 0;
    const sampling::Filter *filter = nullptr;
    bool wrapped = false;
};
float limit(float value) {
    const float x = std::abs(value);
    return x <= 0.93f ? value : std::copysign(0.93f + 0.065f * std::tanh((x - 0.93f) / 0.065f), value);
}
float interpolate(int16_t a, int16_t b, double t) {
    return static_cast<float>((a + (b - a) * t) / 32768.);
}
template <int channels>
std::array<float, channels> strike(const Zone &z, const sampling::Filter &filter, const int16_t *data,
                                   int frames, int loop, bool wrapped, double phase, float warmth) {
    const int k = static_cast<int>(phase);
    auto dry = filter.read<channels>(data, frames, loop, wrapped, k, phase - k);
    if (!warmth || k + filter.span >= lead::Attack::length || z.touch.soft.empty())
        return dry;
    const auto soft =
        filter.read<channels>(z.touch.soft.data(), lead::Attack::length, 0, false, k, phase - k);
    for (int ch = 0; ch < channels; ++ch)
        dry[ch] += warmth * (soft[ch] - dry[ch]);
    return dry;
}
float monoStrike(const Zone &z, const sampling::Filter &filter, const std::vector<int16_t> &data,
                 bool wrapped, double phase, float warmth) {
    return strike<1>(z, filter, data.data(), static_cast<int>(data.size()), z.loop, wrapped, phase,
                     warmth)[0];
}
// 在发送指令的控制线程上恢复琴箱，不在音频回调里回放整段历史。
// 最慢模态的时间常数为 41 ms，半秒前的振动已衰减到约百万分之五。
pluck::History guitarHistory(const Zone &z, const sampling::Bank &bank, unsigned rate, const ns_command &c,
                             float warmth) {
    const double pitch = 440 * std::exp2((c.midi - 69) / 12.);
    const double step = 24000. / rate * pitch / z.hz;
    const double end = c.offset * 24000 * pitch / z.hz;
    if (!z.loop && end >= z.frames)
        return {};
    const auto count = std::min<uint64_t>(std::llround(c.offset * rate), rate / 2);
    auto phase = std::max(0., end - count * step);
    const auto &filter = bank.forStep(step);
    bool wrapped = false;
    pluck::Voice body;
    body.tuneBody(rate, c.velocity / 127.);
    for (uint64_t i = 0; i < count; ++i) {
        if (phase >= z.frames) {
            if (!z.loop)
                break;
            phase = z.loop + std::fmod(phase - z.loop, z.frames - z.loop);
            wrapped = true;
        }
        body.sound(monoStrike(z, filter, z.samples, wrapped, phase, warmth));
        phase += step;
    }
    return body.history;
}
void mix(const Zone &z, const sampling::Filter &filter, bool wrapped, double phase, float gain,
         float *out, float *stem = nullptr, bool lead = false, float warmth = 0,
         const int16_t *line = nullptr) {
    const int k = static_cast<int>(phase);
    const bool head = lead && k + filter.span < piano::Sample::headFrames && !z.sample.head.empty();
    const auto *data = head ? z.sample.head.data() : (line ? line : z.samples.data());
    const int stride = head ? piano::Sample::headFrames : z.frames;
    const int loop = head ? 0 : z.loop;
    float left, right;
    if (z.channels == 2) {
        const auto samples = strike<2>(z, filter, data, stride, loop, wrapped, phase, warmth);
        left = gain * samples[0];
        right = gain * samples[1];
    } else
        left = right = gain * strike<1>(z, filter, data, stride, loop, wrapped, phase, warmth)[0];
    out[0] += left;
    out[1] += right;
    if (stem) {
        stem[0] += left;
        stem[1] += right;
    }
}
} // namespace

struct ns_engine {
    explicit ns_engine(unsigned hz) : rate(hz), strings(hz) {}
    const unsigned rate;
    const sampling::Bank &filters = sampling::Bank::shared();
    piano::Strings strings;
    std::vector<Zone> zones;
    // staging 和 banks 只由控制端修改。音频线程只读已发布的不可变采样。
    Bank staging;
    std::list<Bank> banks;
    const Bank *bank = nullptr;
    uint64_t bankRevision = 0, bytes = 0;
    std::atomic<uint64_t> oldest{0};
    std::atomic<uint64_t> localStarts{0};
    // 生产者保留伴奏内存，回调发布已切换的版本后才回收上一版。
    std::list<Track> tracks;
    std::atomic<uint64_t> current{0};
    uint64_t revision = 0;
    const Track *track = nullptr;
    uint64_t from = 0, until = 0;
    double offset = 0;
    float backingGain = 1;
    std::unique_ptr<capture::Tap> recorder; // 控制线程持有
    capture::Tap *tap = nullptr;            // 回调线程独占，停止发布后不再引用
    std::array<Message, 2048> queue{};
    std::atomic<unsigned> head{0}, tail{0};
    std::atomic<bool> overflow{false};
    // 弓弦和管乐连续换音时，前一音的余振和下一个字头共用剩余空间。
    // 在同一块里累加两个声道和预估峰值，不假设前后音的起收时长相等。
    struct LineFrame {
        float signal[2]{}, peak = 0, room = 0;
    };
    std::array<LineFrame, 512> lineMix{};
    std::array<Voice, 160> voices{};
    uint64_t cursor = 0;
    float volume = 0.65f, target = 0.65f;
    float pedal = 0;
    int profile = 0;
    std::atomic<uint64_t> frames{0}, started{0}, dropped{0}, backingFrames{0};
    std::atomic<unsigned> active{0}, peakVoices{0};
    std::atomic<float> peak{0};

    bool push(Message m) {
        const unsigned i = tail.load(std::memory_order_relaxed);
        const unsigned next = (i + 1) % queue.size();
        if (next == head.load(std::memory_order_acquire)) {
            ++dropped;
            overflow.store(true);
            return false;
        }
        queue[i] = m;
        tail.store(next, std::memory_order_release);
        return true;
    }

    uint64_t frame(double seconds) const {
        return std::llround(seconds * rate);
    }
    void off(Voice &v, bool fast) {
        if (fast)
            v.coupled = false;
        if (v.start >= cursor) {
            v.id = 0;
            return;
        }
        v.sustained = false;
        v.damper.loss = 0;
        v.fade = std::max(v.fade, 1.f / (rate * (fast ? 0.006f : 0.11f)));
        if (fast) {
            // 暂停、取消预排或失焦不产生松键声。已开始的噪声快速淡出。
            if (!v.release.phase)
                v.release.sample = nullptr;
            else
                v.release.stop = std::max(v.release.stop, v.release.level / (rate * 0.006f));
        }
    }
    float depth() const {
        return static_cast<float>(profile & NS_DEEP) / 32.f;
    }
    void sustain(Voice &v) {
        if (pedal <= 0) {
            // 短触键和抬踏板可能在一次设备回调前一起送达。
            if (v.hand && v.start == cursor) {
                v.sustained = false;
                v.end = cursor + rate / 100;
            } else
                off(v, false);
            return;
        }
        v.sustained = true;
        if (v.zone >= local || !zones[v.zone].isPiano || (v.release.sample && v.release.phase))
            return;
        if (!v.gain && pedal < 1) {
            v.end = cursor + rate / 100;
            return;
        }
        if (pedal >= 1)
            v.end = UINT64_MAX;
        v.damper.release(pedal, rate, v.fade);
    }
    void clear() {
        pedal = 0;
        strings.silence();
        until = 0;
        for (auto &v : voices)
            if (v.id)
                off(v, true);
    }
    void finish(int reason) {
        if (auto *current = std::exchange(tap, nullptr))
            current->finish(reason);
    }
    void handle(const Message &message) {
        if (message.start) {
            tap = message.start;
            tap->begin(cursor);
            return;
        }
        if (message.stop) {
            finish(NS_TAKE_DONE);
            return;
        }
        const auto &c = message.command;
        if (message.bank) {
            bank = message.bank;
            profile = c.zone;
            return;
        }
        if (message.track) {
            track = message.track;
            until = 0;
            current.store(track->revision, std::memory_order_release);
            return;
        }
        if (tap && !tap->record(cursor, c, message.band, message.tailDepth))
            finish(NS_TAKE_FULL);
        switch (c.op) {
        case NS_NOTE: {
            auto v = std::find_if(voices.begin(), voices.end(), [](const Voice &a) { return !a.id; });
            if (v == voices.end()) {
                // 踏板叠音时优先回收将要消失的旧声部，不抢占未来的示范音。
                v = std::min_element(voices.begin(), voices.end(),
                                     [](auto &a, auto &b) { return a.end < b.end; });
                ++dropped;
            }
            const Bank *source = c.zone >= local ? bank : nullptr;
            const auto &z = source ? source->entries[c.zone - local] : zones[c.zone];
            const double pitch = 440 * std::exp2((c.midi - 69) / 12.);
            const auto at = std::max(cursor, frame(c.at));
            *v = {c.id,
                  c.zone,
                  c.manual != 0,
                  false,
                  at,
                  at + frame(c.length),
                  c.offset * 24000 * pitch / z.hz,
                  24000. / rate * pitch / z.hz,
                  static_cast<float>(0.62 * std::pow(c.velocity / 100., 1.3)),
                  0,
                  0,
                  {},
                  source,
                  {},
                  {z.isPiano ? (message.tailDepth >= 0 ? message.tailDepth : depth()) : 0.f},
                  z.isPiano && bool(profile & NS_STRINGS)};
            v->band = message.band;
            // 分区和力度已确定。只调整示范本音的增益，恢复播放时按原音长度计算。
            const auto base = v->level;
            if (message.leadRms > 0)
                v->level = z.demoLevel(v->level, message.leadRms, (c.offset + c.length) * pitch / z.hz,
                                       message.line.attack > 0, message.shape.after > 0);
            if (message.line.attack) {
                if (message.motion.active()) {
                    v->envelope.motion = message.motion;
                    const auto size = std::max<uint64_t>(1, frame(c.offset) + frame(c.length));
                    v->phase = v->step * size *
                               message.motion.integral(static_cast<double>(frame(c.offset)) / size);
                }
                v->phase += message.line.entry ? message.line.entry * 24000 : z.response.onset;
                v->envelope.connect(z.response, message.line, rate, v->phase, v->step, frame(c.offset),
                                    frame(c.length));
                // 留出乐句末尾的渐强空间，包括原始采样的循环段。
                if (z.response.heldPeak > 0 && v->level > 0) {
                    const auto peak = message.motion.peak * std::max(1.f, 1 + v->envelope.endChange);
                    const auto limit = std::min(.8, .86 / peak);
                    auto gain =
                        z.response.lineGain(message.line.entry, pitch / z.hz, c.offset + c.length);
                    // 先给校准过的字头留余量，随后按实际切入位置恢复。
                    v->level = std::min(v->level, limit / (z.response.heldPeak * std::max(1., gain)));
                    if (gain < 1 && z.rms > 1e-6) {
                        // 仅抵消受触键力度和恢复上限约束、无法补回的部分。
                        const auto actual = std::clamp(base * 12., v->level, v->level * 3.);
                        gain = std::min(1., gain * std::max(1., message.leadRms / (z.rms * actual)));
                    }
                    if (std::abs(gain - 1) > .01)
                        v->envelope.opening = static_cast<float>(gain - 1);
                }
                v->end += v->envelope.tail;
            }
            if (message.shape.after && !source &&
                (!z.isPiano || (!profile && !(bank && bank->keyUp)))) {
                if (z.sample.headPeak > z.strength)
                    v->level = std::min(v->level, .58 / z.sample.headPeak);
                v->warmth = message.warmth;
                v->envelope.begin(z.response, message.shape, rate, v->phase, v->step);
                if (message.motion.active()) {
                    v->envelope.motion = message.motion;
                    v->envelope.follow(frame(c.offset), frame(c.length));
                }
                v->end += v->envelope.tail;
            }
            if (v->envelope.source) {
                v->envelope.breath = message.breath;
                // 极短的瞬态不应把同一音后面的强弱都压平。仅补回因峰值放弃的
                // 增益，上限约 9.5 dB，仍受触键力度、目标电平和实时余量限制。
                if (z.rms > 1e-6 && v->level > 0) {
                    const auto desired = std::min(base * 12., message.leadRms / z.rms);
                    v->recovery = static_cast<float>(std::clamp(desired / v->level, 1., 3.));
                    // 拨弦的琴箱共鸣不在干声里，额外留出空间。
                    v->ceiling = message.line.attack ? .86f : z.isPiano ? .58f : z.pluck ? .64f : .7f;
                }
            }
            if (z.isPiano && bank && bank->keyUp && bank->releaseIndex[c.midi] >= 0) {
                const auto &up = bank->entries[bank->releaseIndex[c.midi]];
                v->bank = bank;
                const double step = 24000. / rate * pitch / up.hz;
                v->release = {&up, 0, step, static_cast<float>(0.075 * v->level), 0,
                              &filters.forStep(step)};
            }
            if (z.pluck) {
                v->filter = &filters.forStep(v->step);
                v->pluck.begin(z.pluck, rate, pitch, c.velocity, c.offset, z.strength, v->level,
                               v->sustain.fade, v->envelope.source ? v->envelope.support : -1.);
                if (z.pluck == NS_GUITAR && c.offset > 0 && v->envelope.source)
                    v->pluck.history = message.guitar;
                // 乐队示范已经按谱面和制音包络收声，不能再被手弹的自由衰减时限截断。
                if (!v->envelope.source) {
                    const bool box = z.pluck == NS_MUSIC_BOX;
                    v->pluck.limit = at + frame(std::max(0., (box ? 2.35 : 6.0) - c.offset));
                    v->end = box ? v->pluck.limit : std::min(v->end, v->pluck.limit);
                }
            } else {
                // 钢琴沿用独立的对照设置。其他示范主奏沿着原录音时间校准，手弹和伴奏不变。
                const int settings = z.isPiano ? profile : (message.leadRms > 0 ? NS_TUNE : 0);
                const auto &sample =
                    message.line.attack && message.motion.active() && !z.voiced.curve.empty()
                        ? z.voiced
                        : z.sample;
                double fastest = v->step;
                if ((settings & NS_TUNE) && !sample.curve.empty()) {
                    double factor = 0;
                    for (const auto &point : sample.curve)
                        factor = std::max(factor, point.ratio);
                    fastest *= factor;
                }
                // 循环校音的斜率和原唱的速度曲线会同时作用于同一采样点。
                if (message.line.attack && message.motion.active()) {
                    const auto &rates = message.motion.rate;
                    fastest *= *std::max_element(rates.begin(), rates.end());
                    double slope = 0;
                    for (const auto &point : z.tuning.points)
                        slope = std::max(slope, point.slope);
                    fastest *= 1 + slope * z.tuning.scale;
                }
                v->filter = &filters.forStep(fastest);
                v->sustain.begin(sample, settings, z.loop, rate, v->phase, v->step, v->level);
            }
            break;
        }
        case NS_RETIME:
        case NS_RELEASE: {
            bool cancel = false;
            for (auto &v : voices)
                if (v.id == c.id) {
                    if (v.pluck.kind == NS_MUSIC_BOX && !v.envelope.source &&
                        ((v.hand && v.start <= cursor) || c.op == NS_RETIME))
                        continue;
                    if (c.op == NS_RETIME) {
                        const auto stop = frame(c.at);
                        const auto current = std::max(cursor, v.start);
                        const auto length = stop > current ? stop - current : 0;
                        v.envelope.retime(length);
                        if (v.envelope.breath.frames) {
                            const auto tailStart = current + v.envelope.tail;
                            v.envelope.breath.retime(v.end > tailStart ? v.end - tailStart : 0, length);
                        }
                        v.end = stop + v.envelope.tail;
                        if (v.pluck.kind && !v.envelope.source)
                            v.end = std::min(v.end, v.pluck.limit);
                        if (message.tailDepth >= 0 && !v.hand && !v.fade && v.zone < local &&
                            zones[v.zone].isPiano)
                            v.damper.depth = message.tailDepth;
                    } else if (v.hand && pedal && !v.pluck.kind)
                        sustain(v);
                    else if (v.hand && v.start == cursor)
                        v.end = cursor + rate / 100;
                    else {
                        cancel = !v.hand && v.coupled;
                        off(v, !v.hand);
                    }
                }
            if (cancel && std::none_of(voices.begin(), voices.end(),
                                       [](const Voice &v) { return v.id && v.coupled; }))
                strings.silence();
        } break;
        case NS_PEDAL:
            pedal = !c.manual        ? 0.f
                    : c.velocity > 0 ? static_cast<float>(c.velocity)
                    : depth()        ? depth()
                                     : 1.f;
            for (auto &v : voices)
                if (v.id && v.sustained)
                    sustain(v);
            break;
        case NS_GAIN:
            target = static_cast<float>(c.velocity);
            break;
        case NS_BACKING:
            backingGain = c.velocity > 0 ? static_cast<float>(c.velocity) : 1.f;
            from = frame(c.at);
            offset = c.offset * 22050.;
            until = from + frame(c.length);
            break;
        case NS_STOP_BACKING:
            until = 0;
            break;
        case NS_SILENCE:
            clear();
            break;
        case NS_PROFILE:
            profile = c.zone;
            break;
        }
    }
};

ns_engine *ns_create(int abi, unsigned rate) {
    if (abi != NS_AUDIO_ABI || rate < 8000 || rate > 192000)
        return nullptr;
    return new ns_engine(rate);
}
void ns_destroy(ns_engine *engine) {
    delete engine;
}
int ns_zone(ns_engine *e, const int16_t *data, int frames, int channels, int loop, double hz) {
    if (!e || !data || e->frames || e->zones.size() >= local || frames < 2 || frames > 2400000 ||
        (channels != 1 && channels != 2) || loop < 0 || loop >= frames || !(hz > 1 && hz < 24000))
        return -1;
    e->zones.push_back({{data, data + frames * channels}, frames, channels, loop, hz, {}});
    auto &z = e->zones.back();
    std::vector<float> observed;
    z.peaks.include(z.samples, z.channels, z.loop, false, &observed);
    z.measure(observed);
    z.response.measure(z.samples.data(), z.frames, z.channels, z.loop, observed);
    z.touch.prepare(z.samples.data(), z.frames, z.channels, z.loop, z.hz);
    z.peaks.include(z.touch.soft, z.channels, z.loop);
    return static_cast<int>(e->zones.size() - 1);
}
int ns_piano(ns_engine *e, int zone, const double *pairs, int count) {
    if (!e || e->frames || zone < 0 || static_cast<size_t>(zone) >= e->zones.size())
        return 0;
    auto &z = e->zones[zone];
    if (z.pluck || (!z.isPiano && !z.sample.curve.empty()) ||
        !z.sample.setup(pairs, count, z.samples.data(), z.frames, z.channels, z.loop))
        return 0;
    z.isPiano = true;
    z.sample.prepareHead(z.samples.data(), z.frames, z.channels, z.loop, z.hz);
    if (!z.sample.head.empty()) {
        z.touch.prepare(z.sample.head.data(), piano::Sample::headFrames, z.channels, 0, z.hz);
        z.peaks.include(z.sample.head, z.channels, z.loop);
        z.peaks.include(z.touch.soft, z.channels, z.loop);
    }
    return 1;
}
int ns_tuning(ns_engine *e, int zone, const double *pairs, int count) {
    if (!e || e->frames || zone < 0 || static_cast<size_t>(zone) >= e->zones.size())
        return 0;
    auto &z = e->zones[zone];
    if (z.pluck || z.isPiano ||
        !z.sample.setup(pairs, count, z.samples.data(), z.frames, z.channels, 0))
        return 0;
    z.voiced.curve.clear();
    z.aligned.clear();
    z.tuning.points.clear();
    // 有独立循环校音点时才测量。保留未启用起音校准的分区原有的音头。
    if (z.loop && z.channels == 1 && z.hz >= lead::minLineHz && count >= 2 &&
        std::abs(z.sample.curve.back().frame - z.loop) <= 2)
        z.tuning.prepare(z.samples.data() + z.loop, z.frames - z.loop,
                         z.hz / z.sample.curve.back().ratio);
    z.ring.clear();
    if (!z.loop && z.channels == 1 && !z.sample.curve.empty())
        z.ring = lead::resonance(z.samples.data(), z.frames, z.hz / z.sample.curve.back().ratio,
                                 z.rms, z.response);
    z.peaks.include(z.ring, z.channels);
    return 1;
}
int ns_line_tuning(ns_engine *e, int zone, const double *pairs, int count) {
    if (!ns_tuning(e, zone, pairs, count))
        return 0;
    auto &z = e->zones[zone];
    if (z.channels == 1) {
        lead::stabilize(z.voiced, z.aligned, z.samples.data(), z.frames, z.loop, z.hz, pairs, count);
        z.peaks.include(z.aligned, z.channels, z.loop);
        if (!z.aligned.empty())
            z.tuning.prepare(z.aligned.data() + z.loop, z.frames - z.loop,
                             z.hz / z.voiced.curve.back().ratio);
    }
    return 1;
}
int ns_pluck(ns_engine *e, int zone, int kind) {
    if (!e || e->frames || zone < 0 || static_cast<size_t>(zone) >= e->zones.size() ||
        (kind != NS_GUITAR && kind != NS_MUSIC_BOX))
        return 0;
    auto &z = e->zones[zone];
    if (z.channels != 1 || z.isPiano || z.pluck || !z.sample.curve.empty())
        return 0;
    z.pluck = kind;
    if (kind == NS_MUSIC_BOX && z.frames >= 2400 && z.attack > 0) {
        // 各音区的簧片起振速度不同。用 10–35 ms 和前 100 ms 比较，仅补偿起振较慢的分区。
        double sum = 0;
        for (int i = 240; i < 840; ++i) {
            const double x = z.samples[i] / 32768.;
            sum += x * x;
        }
        const auto ratio = std::sqrt(sum / 600) / z.attack;
        z.response.strikeLift = static_cast<float>(std::clamp(.9 - ratio, 0., .30));
    }
    return 1;
}
int ns_stage(ns_engine *e, const int16_t *data, int frames, int channels, double hz) {
    if (!e || !data || frames < 2400 || frames > 144000 || (channels != 1 && channels != 2) ||
        !(hz > 1 && hz < 24000) || e->staging.entries.size() >= 256)
        return -1;
    const auto size = frames * channels * sizeof(int16_t);
    if (e->staging.bytes + size > maxBytes || e->bytes + e->staging.bytes + size > 2 * maxBytes)
        return -1;
    e->staging.entries.push_back({{data, data + frames * channels}, frames, channels, 0, hz, {}});
    e->staging.entries.back().measure();
    e->staging.bytes += size;
    return local + static_cast<int>(e->staging.entries.size()) - 1;
}
void ns_discard(ns_engine *e) {
    if (e)
        e->staging = {};
}
uint64_t ns_collect(ns_engine *e) {
    if (!e)
        return 0;
    const auto used = e->oldest.load(std::memory_order_acquire);
    while (!e->banks.empty() && e->banks.front().revision < used) {
        e->bytes -= e->banks.front().bytes;
        e->banks.pop_front();
    }
    const auto active = e->current.load(std::memory_order_acquire);
    while (!e->tracks.empty() && e->tracks.front().revision < active)
        e->tracks.pop_front();
    return e->bytes + e->staging.bytes;
}
int ns_swap_bank(ns_engine *e, int profile) {
    if (!e || (profile != NS_KEY_UP && (profile & ~(NS_TUNE | NS_DECAY | NS_DEEP | NS_STRINGS))))
        return 0;
    ns_collect(e);
    if (e->banks.size() >= 8 && (e->staging.bytes || !e->banks.back().bytes))
        return 0;
    e->staging.keyUp = profile == NS_KEY_UP;
    if (e->staging.keyUp && !e->staging.prepareReleases())
        return 0;
    e->banks.push_back(std::move(e->staging));
    e->staging = {};
    auto &next = e->banks.back();
    next.revision = ++e->bankRevision;
    if (!e->push({{NS_PROFILE, 0, profile}, nullptr, &next})) {
        e->staging = std::move(next);
        e->banks.pop_back();
        return 0;
    }
    e->bytes += next.bytes;
    return 1;
}
uint64_t ns_local_starts(ns_engine *e) {
    return e ? e->localStarts.load() : 0;
}
static int sendNote(ns_engine *e, ns_command c, float tailDepth, bool band = false, float leadRms = 0,
                    ns_expression expression = {}) {
    if (!e || c.op < NS_NOTE || c.op > NS_PROFILE || !(c.at >= 0 && c.at < 1e9) ||
        !(c.length >= 0 && c.length <= 86400) || !(c.offset >= 0 && c.offset <= 86400) ||
        !(c.velocity >= 0 && c.velocity <= 127) || (c.op == NS_GAIN && c.velocity > 1))
        return 0;
    if ((c.op == NS_PEDAL || c.op == NS_BACKING) && c.velocity > 1)
        return 0;
    if (c.op == NS_PROFILE && (c.zone & ~(NS_TUNE | NS_DECAY | NS_DEEP | NS_STRINGS)))
        return 0;
    if (c.op == NS_NOTE) {
        if (c.zone < 0 || c.midi < 0 || c.midi > 127 || !c.id || !c.length)
            return 0;
        if (c.zone >= local) {
            if (e->banks.empty() || e->banks.back().keyUp ||
                static_cast<size_t>(c.zone - local) >= e->banks.back().entries.size())
                return 0;
        } else if (static_cast<size_t>(c.zone) >= e->zones.size()) {
            return 0;
        }
    }
    if (tailDepth >= 0 && c.op == NS_NOTE && (c.zone >= local || !e->zones[c.zone].isPiano))
        return 0;
    const auto &[shape, warmth, line, motion, length, breath, drop] = expression;
    if (shape.after && c.zone >= local)
        return 0;
    if (line.attack && (c.zone >= local || e->zones[c.zone].isPiano || e->zones[c.zone].pluck))
        return 0;
    Message message{c, nullptr, nullptr, tailDepth, band, leadRms};
    if (!message.breath.set(breath, drop, e->rate))
        return 0;
    if (motion && shape.after) {
        const auto &z = e->zones[c.zone];
        const double pitch = 440 * std::exp2((c.midi - 69) / 12.);
        if (!message.motion.damp(motion, length, z.response, shape.support, c.offset + c.length,
                                 pitch / z.hz))
            return 0;
    } else if (motion && !message.motion.set(motion, length))
        return 0;
    message.line = line;
    message.shape = shape;
    message.warmth = warmth;
    if (shape.after && c.offset > 0 && e->zones[c.zone].pluck == NS_GUITAR)
        message.guitar = guitarHistory(e->zones[c.zone], e->filters, e->rate, c, message.warmth);
    return e->push(message);
}
int ns_send(ns_engine *e, ns_command c) {
    return sendNote(e, c, -1);
}
static float tailDepth(double tail) {
    // 与 Damper::release 的收音时长公式互逆，始终小于全踏。
    return static_cast<float>((tail - .11) / (tail + .27));
}
int ns_send_with_tail(ns_engine *e, ns_command c, double tail) {
    if (!c.id || c.manual || (c.op != NS_NOTE && c.op != NS_RETIME) || !(tail >= .11 && tail <= 1.2))
        return 0;
    return sendNote(e, c, tailDepth(tail));
}
int ns_send_demo(ns_engine *e, ns_command c, double tail, double rms) {
    if (c.op != NS_NOTE || c.manual || !(rms >= 0 && rms <= .18) ||
        (tail != 0 && !(tail >= .11 && tail <= 1.2)))
        return 0;
    return sendNote(e, c, tail ? tailDepth(tail) : -1.f, false, static_cast<float>(rms));
}
int ns_send_lead(ns_engine *e, ns_command c, double rms, ns_contour shape) {
    return ns_send_touch(e, c, rms, shape, 0);
}
int ns_send_touch(ns_engine *e, ns_command c, double rms, ns_contour shape, double warmth) {
    ns_expression phrase{};
    phrase.struck = shape;
    phrase.warmth = warmth;
    return ns_send_expression(e, c, rms, phrase);
}
int ns_send_line(ns_engine *e, ns_command c, double rms, ns_line line) {
    return ns_send_line_motion(e, c, rms, line, nullptr, 0);
}
int ns_send_line_motion(ns_engine *e, ns_command c, double rms, ns_line line, const float *motion,
                        int length) {
    ns_expression phrase{};
    phrase.line = line;
    phrase.motion = motion;
    phrase.length = length;
    return ns_send_expression(e, c, rms, phrase);
}
int ns_send_expression(ns_engine *e, ns_command c, double rms, ns_expression expression) {
    if (c.op != NS_NOTE || c.manual || !(rms > 0 && rms <= .18))
        return 0;
    const auto &shape = expression.struck;
    const auto &line = expression.line;
    if (shape.after) {
        if (line.attack || (!expression.motion && expression.length) ||
            !(expression.warmth >= 0 && expression.warmth <= 1 && shape.softness >= 0 &&
              shape.softness <= 1 && shape.before >= 0 && shape.before <= .05 && shape.after >= .01 &&
              shape.after <= .11 && shape.support >= 0 && shape.support <= 6))
            return 0;
    } else if (expression.warmth || (!expression.motion && expression.length) ||
               !(line.entry >= 0 && line.entry <= .16 && line.attack >= .002 && line.attack <= .05 &&
                 line.before >= 0 && line.before <= .05 && line.after >= .01 && line.after <= .11 &&
                 line.end_db >= -4 && line.end_db <= 2))
        return 0;
    return sendNote(e, c, -1, false, static_cast<float>(rms), expression);
}
int ns_send_band(ns_engine *e, ns_command c) {
    if (!e || c.op != NS_NOTE || c.manual || c.zone < 0 || c.zone >= local ||
        static_cast<size_t>(c.zone) >= e->zones.size() || e->zones[c.zone].isPiano)
        return 0;
    return sendNote(e, c, -1, true);
}
int ns_capture_begin(ns_engine *e) {
    if (!e || e->recorder)
        return 0;
    try {
        auto fresh = std::make_unique<capture::Tap>();
        Message message{};
        message.start = fresh.get();
        if (!e->push(message))
            return 0;
        e->recorder = std::move(fresh);
        return 1;
    } catch (const std::bad_alloc &) {
        return 0;
    }
}
int ns_capture_end(ns_engine *e) {
    if (!e || !e->recorder || e->recorder->stopping || e->recorder->state.load() >= NS_TAKE_DONE)
        return 0;
    Message message{};
    message.stop = true;
    if (!e->push(message))
        return 0;
    e->recorder->stopping = true;
    return 1;
}
ns_take ns_capture_pending(ns_engine *e) {
    return e && e->recorder ? e->recorder->pending() : ns_take{};
}
int ns_capture_pull(ns_engine *e, float *samples, unsigned frames, double *events, unsigned count) {
    if (!e || !e->recorder || (!samples && frames) || (!events && count))
        return 0;
    const auto pending = ns_capture_pending(e);
    if (frames > pending.frames || count > pending.events)
        return 0;
    e->recorder->audio.read(samples, frames);
    e->recorder->actions.read(events, count);
    return 1;
}
int ns_capture_clear(ns_engine *e) {
    const auto pending = ns_capture_pending(e);
    if (pending.state < NS_TAKE_DONE || pending.frames || pending.events)
        return 0;
    e->recorder.reset();
    return 1;
}
int ns_pcm(ns_engine *e, const int16_t *p, int frames) {
    if (!e || frames < 0 || frames > 360 * 22050 || (frames && !p))
        return 0;
    ns_collect(e);
    if (e->tracks.size() >= 4)
        return 0;
    e->tracks.push_back({{}, ++e->revision});
    auto &t = e->tracks.back();
    if (frames)
        t.data.assign(p, p + frames * 2);
    t.peaks.include(t.data, 2, 0, true);
    if (e->push({{}, &t}))
        return 1;
    e->tracks.pop_back();
    return 0;
}
ns_stats ns_read(ns_engine *e) {
    return {e->frames, e->started, e->dropped, e->backingFrames, e->active, e->peakVoices, e->peak};
}

// 回调内只访问已准备的数据，无文件、锁、分配或 JS 调用。
void ns_render(ns_engine *e, float *out, unsigned frames) {
    auto head = e->head.load(std::memory_order_relaxed);
    const auto tail = e->tail.load(std::memory_order_acquire);
    while (head != tail) {
        e->handle(e->queue[head]);
        head = (head + 1) % e->queue.size();
    }
    e->head.store(head, std::memory_order_release);
    if (e->overflow.exchange(false)) {
        e->clear();
        e->finish(NS_TAKE_FULL);
    }
    if (e->tap && !e->tap->prepare(frames))
        e->finish(NS_TAKE_FULL);
    auto *tap = e->tap;
    std::fill_n(out, 2 * frames, 0.f);
    unsigned count = 0;
    auto oldest = e->bank ? e->bank->revision : 0;
    const auto leadRoom = [&](uint64_t now) {
        // 默认主音量 .65 下给合奏留到 .91，低于软限幅起点 .93。
        if (!e->track || now < e->from || now >= e->until)
            return 1.4f;
        const auto sample = e->offset + (now - e->from) * 22050. / e->rate;
        return 1.4f - e->backingGain * e->track->peaks.at(sample);
    };
    auto voices = [&](bool coupled, unsigned begin, unsigned limit, ns_engine::LineFrame *lines = nullptr) {
        for (auto &v : e->voices) {
            if (!v.id || v.coupled != coupled)
                continue;
            // 尚未到起音时间的声部也持有它排入队列时的录音。
            if (v.bank)
                oldest = std::min(oldest, v.bank->revision);
            if (v.start >= e->cursor + limit)
                continue;
            const auto &z = v.zone >= local ? v.bank->entries[v.zone - local] : e->zones[v.zone];
            const bool ring = v.envelope.source && !v.envelope.attack && !z.ring.empty();
            const bool expressive = v.envelope.attack && v.envelope.motion.active();
            const bool tune = expressive && !z.tuning.points.empty();
            const auto *line = expressive && !z.aligned.empty() ? z.aligned.data() : nullptr;
            const auto size = ring ? static_cast<int>(z.ring.size()) : z.frames;
            if (v.start >= e->cursor + begin) {
                ++e->started;
                if (v.zone >= local)
                    ++e->localStarts;
            }
            const auto first = static_cast<unsigned>(std::max(v.start, e->cursor + begin) - e->cursor);
            for (unsigned i = first; i < limit; ++i) {
                // 共鸣琴音经琴弦网络后整体抄入主奏轨，其他声部分别累加。
                auto *stem = tap && !coupled ? tap->channel(i, v.band) : nullptr;
                if (e->cursor + i >= v.end && v.envelope.source) {
                    v.id = 0;
                    break;
                }
                if (e->cursor + i >= v.end && !v.fade) {
                    const float amount = v.hand ? (v.sustained ? e->pedal : 0) : v.damper.depth;
                    v.damper.release(amount, e->rate, v.fade);
                }
                if (v.fade) {
                    auto &up = v.release;
                    if (up.sample) {
                        if (!up.phase)
                            ++e->localStarts;
                        mix(*up.sample, *up.filter, false, up.phase, up.level, out + 2 * i, stem);
                        up.phase += up.step;
                        up.level -= up.stop;
                        if (up.phase >= up.sample->frames || up.level <= 0)
                            up.sample = nullptr;
                    }
                    v.gain -= v.fade + v.damper.loss * v.gain;
                    if (v.gain <= 0) {
                        if (up.sample)
                            continue;
                        v.id = 0;
                        break;
                    }
                } else if (!v.damper.caught) {
                    v.gain = std::min(1.f, v.gain + 500.f / e->rate);
                }
                if (v.phase >= size) {
                    if (!z.loop) {
                        v.id = 0;
                        break;
                    }
                    v.wrapped = true;
                    v.phase = z.loop + std::fmod(v.phase - z.loop, z.frames - z.loop);
                }
                const auto phase = tune && v.phase >= z.loop
                                       ? z.tuning.read(v.phase, z.loop, z.frames)
                                       : v.phase;
                auto amplitude = static_cast<float>(v.gain * v.level);
                if (v.envelope.source)
                    amplitude *= v.envelope.next(e->cursor + i, v.end, phase);
                auto *target = lines && v.envelope.attack ? &lines[i - begin] : nullptr;
                if (v.recovery > 1.001f || target) {
                    const auto peak = z.peaks.at(phase);
                    if (v.recovery > 1.001f) {
                        const auto room = target ? target->room : leadRoom(e->cursor + i);
                        const auto budget = std::min(v.ceiling, room);
                        const auto original = static_cast<float>(v.level) * v.envelope.unshaped;
                        const auto high = std::max(amplitude, original) * peak;
                        amplitude *= std::clamp(budget / std::max(1e-7f, high), 1.f, v.recovery);
                    }
                    if (target)
                        target->peak += amplitude * peak;
                }
                if (target) {
                    mix(z, *v.filter, v.wrapped, phase, amplitude, target->signal, nullptr, true,
                        v.warmth, line);
                } else if (v.pluck.kind || ring) {
                    const auto &data = ring ? z.ring : z.samples;
                    const auto sample = monoStrike(z, *v.filter, data, v.wrapped, v.phase, v.warmth);
                    const auto value = (ring ? sample : v.pluck.sound(sample)) * amplitude;
                    out[2 * i] += value;
                    out[2 * i + 1] += value;
                    if (stem) {
                        stem[0] += value;
                        stem[1] += value;
                    }
                } else {
                    mix(z, *v.filter, v.wrapped, phase, amplitude, out + 2 * i, stem,
                        v.envelope.source != nullptr, v.warmth, line);
                }
                v.sustain.advance(v.phase, v.step, v.level, v.envelope.ratio);
                if (v.pluck.transient && !--v.pluck.transient)
                    v.sustain.fade = v.pluck.tailFade;
                if (v.level < 1e-7 && v.sustain.fade < 1) {
                    v.id = 0;
                    break;
                }
            }
            if (v.id && limit == frames)
                ++count;
        }
    };
    // 先混入参与共鸣的琴声。其他乐器、原声对照和伴奏随后加入。
    if (e->strings.active() || std::any_of(e->voices.begin(), e->voices.end(),
                                           [](const Voice &v) { return v.id && v.coupled; })) {
        voices(true, 0, frames);
        e->strings.apply(out, frames, e->pedal);
        if (tap)
            for (unsigned i = 0; i < frames; ++i)
                std::copy_n(out + 2 * i, 2, tap->channel(i, false));
    }
    const bool hasLines = std::any_of(e->voices.begin(), e->voices.end(), [&](const Voice &v) {
        return v.id && v.envelope.attack && v.start < e->cursor + frames;
    });
    if (!hasLines)
        voices(false, 0, frames);
    else {
        for (unsigned begin = 0; begin < frames;) {
            const auto length = std::min(frames - begin, static_cast<unsigned>(e->lineMix.size()));
            for (unsigned j = 0; j < length; ++j)
                e->lineMix[j] = {{}, 0, leadRoom(e->cursor + begin + j)};
            voices(false, begin, begin + length, e->lineMix.data());
            for (unsigned j = 0; j < length; ++j) {
                const auto &line = e->lineMix[j];
                const auto i = begin + j;
                // 与伴奏及其他琴键分开，只收窄超出实际余量的主奏。
                const auto gain = line.peak > line.room ? line.room / line.peak : 1.f;
                auto *stem = tap ? tap->channel(i, false) : nullptr;
                for (int ch = 0; ch < 2; ++ch) {
                    const auto sample = line.signal[ch] * gain;
                    out[2 * i + ch] += sample;
                    if (stem)
                        stem[ch] += sample;
                }
            }
            begin += length;
        }
    }
    e->oldest.store(oldest, std::memory_order_release);
    uint64_t backing = 0;
    float peak = e->peak.load();
    for (unsigned i = 0; i < frames; ++i) {
        const auto pos = e->cursor + i;
        if (e->track && pos >= e->from && pos < e->until) {
            const auto &p = e->track->data;
            const double f = e->offset + (pos - e->from) * 22050. / e->rate;
            const size_t k = static_cast<size_t>(f);
            if (k < p.size() / 2) {
                const size_t next = std::min(k + 1, p.size() / 2 - 1);
                for (int ch = 0; ch < 2; ++ch) {
                    const auto value =
                        e->backingGain * interpolate(p[2 * k + ch], p[2 * next + ch], f - k);
                    out[i * 2 + ch] += value;
                    if (tap)
                        tap->channel(i, true)[ch] += value;
                }
                ++backing;
            }
        }
        e->volume += (e->target - e->volume) * std::min(1.f, 200.f / e->rate);
        for (int ch = 0; ch < 2; ++ch) {
            auto &x = out[i * 2 + ch];
            x = limit(e->volume * x);
            peak = std::max(peak, std::abs(x));
        }
    }
    if (tap)
        tap->commit(frames);
    e->backingFrames += backing;
    e->peak = peak;
    e->active = count;
    e->peakVoices = std::max(count, e->peakVoices.load());
    e->cursor += frames;
    e->frames = e->cursor;
}
