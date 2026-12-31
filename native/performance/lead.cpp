#include "lead.h"
#include <cmath>

namespace lead {
namespace {
constexpr int maxWidth = 48, headSamples = 2400;

struct Color {
    double tilt, energy;
};
Color soften(std::vector<int16_t> &soft, const int16_t *data, int frames, int channels, int width,
             double rawPower) {
    constexpr int length = Attack::length;
    // 等宽的前向、后向平均等价于以当前采样点为中心的三角窗。
    // 低音的接触时间较长。双声道使用相同的增益，避免改变声像。
    std::array<int, length + maxWidth> box;
    std::array<float, length * 2> filtered;
    double cross = 0, softPower = 0, rawPeak = 0, softPeak = 0;
    for (int ch = 0; ch < channels; ++ch) {
        const auto *p = data + frames * ch;
        int sum = width * p[0];
        for (int k = 0; k < length + width - 1; ++k) {
            sum += p[std::min(k, frames - 1)] - p[std::max(0, k - width)];
            box[k] = sum;
        }
        sum = 0;
        for (int j = 0; j < width - 1; ++j)
            sum += box[j];
        for (int k = 0; k < length; ++k) {
            sum += box[k + width - 1];
            const double dry = p[k], wet = static_cast<double>(sum) / (width * width);
            sum -= box[k];
            filtered[ch * length + k] = static_cast<float>(wet);
            if (k < headSamples) {
                cross += wet * dry;
                softPower += wet * wet;
            }
            rawPeak = std::max(rawPeak, std::abs(dry));
            softPeak = std::max(softPeak, std::abs(wet));
        }
    }
    if (softPower < 1)
        return {};
    const auto gain =
        std::min({1.7, std::sqrt(rawPower / softPower), std::min(32767., rawPeak) / softPeak});
    // 对峰值限制下无法补足能量的采样，保留至少 94% 的原声投影。
    // 在声道间共用同一个上限，避免音色变化时声像漂移。
    const double blend = .06 / std::max(.06, 1 - gain * cross / rawPower);
    double energy = 0, slope = 0;
    soft.resize(length * channels);
    for (int ch = 0; ch < channels; ++ch)
        for (int k = 0; k < length; ++k) {
            // 在最初的触弦之后平滑接回原声，避免长音被一直盖住高频。
            const auto weight = Envelope::ease(std::clamp((length - 2 - k) / 1200.f, 0.f, 1.f));
            const double dry = data[ch * frames + k], wet = filtered[ch * length + k] * gain;
            soft[ch * length + k] =
                static_cast<int16_t>(std::lround(dry + weight * blend * (wet - dry)));
            if (k < headSamples) {
                const double v = soft[ch * length + k];
                const double d = k ? v - soft[ch * length + k - 1] : 0;
                energy += v * v;
                slope += d * d;
            }
        }
    return {slope / std::max(1., energy), energy};
}
} // namespace

void Attack::prepare(const int16_t *data, int frames, int channels, int loop, double hz) {
    soft.clear();
    if (frames < length || (loop && loop < length) || hz > 2400)
        return;
    double rawPower = 0, slope = 0;
    for (int ch = 0; ch < channels; ++ch) {
        const auto *p = data + frames * ch;
        for (int k = 0; k < headSamples; ++k) {
            const double x = p[k], delta = k ? x - p[k - 1] : 0;
            rawPower += x * x;
            slope += delta * delta;
        }
    }
    if (rawPower < 1)
        return;
    // 同一音高，电吉他的能量可能集中在比钢琴高得多的泛音。由归一化的一阶差分
    // 缩短高频采样的平滑窗口，不能只按基频估计触弦时间。
    const double period = std::clamp(24000 / (4.5 * hz), 3., 24.);
    const double widthLimit = 1.5 * std::sqrt(rawPower / (slope + 1));
    const int width = static_cast<int>(std::lround(std::clamp(widthLimit, 2., period)));

    const auto current = soften(soft, data, frames, channels, width, rawPower);
    if (current.tilt <= .64 * slope / rawPower)
        return;
    // 柔触后高频几乎没有变化时才尝试更长的接触时间，最长不超过约三分之一个周期。
    // 候选起音需保留至少 98% 的能量，且确实比原有柔触更柔和。
    const double maximum = std::clamp(24000 / (3 * hz), 3., double(maxWidth));
    const int longer = static_cast<int>(std::lround(std::clamp(widthLimit * 1.6, 2., maximum)));
    if (longer <= width)
        return;
    std::vector<int16_t> alternative;
    const auto select = [&](int size) {
        const auto next = soften(alternative, data, frames, channels, size, rawPower);
        if (next.energy < .98 * rawPower || next.tilt >= .96 * current.tilt)
            return false;
        soft.swap(alternative);
        return true;
    };
    // 录音峰值过大时长窗可能无法补回能量，尝试中间宽度。
    if (!select(longer) && longer - width >= 2)
        select((width + longer) / 2);
}

void PeakMap::include(const std::vector<int16_t> &pcm, int channels, int loop, bool interleaved) {
    if (pcm.empty())
        return;
    const int frames = static_cast<int>(pcm.size()) / channels;
    const int blocks = (frames + hop - 1) / hop;
    const int stride = interleaved ? channels : 1;
    peaks.resize(std::max(peaks.size(), static_cast<std::size_t>(blocks + 1)));
    for (int i = 0; i < blocks; ++i) {
        // 左右节点都包含整窗和下一采样，线性插值也不会低估窗口里的峰值。
        int high = 0;
        const auto end = std::min(frames, (i + 1) * hop + 1);
        for (int ch = 0; ch < channels; ++ch) {
            const auto *data = pcm.data() + (interleaved ? ch : ch * frames);
            for (int k = i * hop; k < end; ++k)
                high = std::max(high, std::abs(int(data[k * stride])));
        }
        const auto peak = high / 32768.f;
        peaks[i] = std::max(peaks[i], peak);
        peaks[i + 1] = std::max(peaks[i + 1], peak);
    }
    // 每窗最多改变约 1.2 dB。跨循环也提前收拢，避免遇到瞬态时突然缩小音量。
    const int count = static_cast<int>(peaks.size()) - 1;
    auto connect = [&] {
        if (!loop)
            return;
        const auto k = loop / hop;
        const auto high = std::max({peaks[k], peaks[k + 1], peaks[count - 1], peaks[count]});
        peaks[k] = peaks[k + 1] = peaks[count - 1] = peaks[count] = high;
    };
    connect();
    for (int pass = 0; pass < (loop ? 2 : 1); ++pass) {
        for (int i = 1; i <= count; ++i)
            peaks[i] = std::max(peaks[i], peaks[i - 1] * .87f);
        for (int i = count; i > 0; --i)
            peaks[i - 1] = std::max(peaks[i - 1], peaks[i] * .87f);
        connect();
    }
}

void Response::measure(const int16_t *samples, int frames, int channels, int loop) {
    level.fill(1);
    masked.fill(1);
    held.fill(1);
    double head = 0;
    // 控制线程上测量双声道琴身，不用不同琴键共用一条衰减曲线。
    constexpr int stride = 2400;
    for (int i = 1; i <= last; ++i) {
        const auto start = stride * (i - 1), end = std::min(frames, stride * (i + 1));
        if (end <= start) {
            level[i] = level[i - 1];
            masked[i] = masked[i - 1];
            held[i] = held[i - 1];
            lossDb[i] = lossDb[i - 1];
            continue;
        }
        double energy = 0;
        for (int ch = 0; ch < channels; ++ch)
            for (int k = start; k < end; ++k) {
                const double x = samples[frames * ch + k];
                energy += x * x;
            }
        const double power = energy / ((end - start) * channels);
        if (i == 1)
            head = power;
        // 基础琴身保留每秒至少 3.5 dB 自然减弱，连唱保留至少 2.2 dB。慢音不额外衰减。
        const double loss = 10 * std::log10((head + 1) / (power + 1));
        lossDb[i] = static_cast<float>(loss);
        const double deficit = std::clamp(loss - .35 * (i - 1), 0., 18.);
        const double base = std::min(10., .62 * deficit);
        // 循环采样会再次经过较强的片段。一次性木片采样没有回环，
        // 衰减很快时允许用完额外的 6 dB，仍受实际衰减量限制。
        const double sustain = std::max(0., loss - .22 * (i - 1));
        const double top = std::min({loop ? 12. : 16., sustain, base + std::min(6., 3.5 * (i - 1))});
        level[i] = static_cast<float>(std::pow(10., base / 20));
        masked[i] = static_cast<float>(std::pow(10., top / 20));
        // 弦乐、管乐原采样起音较慢，进入稳定段后可能比开头高出数倍。保留些许运弓变化。
        held[i] = static_cast<float>(std::pow(10., std::clamp(.68 * loss, -8.5, 1.5) / 20));
    }
    // 弓弦、管乐的起音可能先有一段静音。按左右声道合计的 5 ms 实际功率找出
    // 发声点，留 6 ms 引子。只给独立起音使用，连奏和手弹不叠加偏移。
    onset = 0;
    if (head > 1 && frames >= 4800) {
        double early = 0;
        bool found = false;
        for (int start = 0; start < 1200; start += block) {
            double power = 0;
            for (int ch = 0; ch < channels; ++ch)
                for (int k = start; k < start + block; ++k) {
                    const double x = samples[ch * frames + k];
                    power += x * x;
                }
            early += power;
            if (!found && power >= .05 * head * block * channels) {
                onset = std::clamp(start - 144, 0, 672);
                found = true;
            }
        }
        // 按前 50 ms 平均功率适量扶起慢起音，100 ms 后回到稳定段。
        const double loss = 10 * std::log10((head + 1) / (early / (1200 * channels) + 1));
        held[0] = static_cast<float>(std::pow(10., std::clamp(.7 * loss, -2., 6.) / 20));
    }
    // 对稳定段按处理后的实际峰值留余量。晚到的运弓峰值不能再次压低句首。
    // 线性插值不会超出相邻端点，循环后的增益也要计入。
    const auto repeat = *std::max_element(held.begin() + std::min(last, frames / stride), held.end());
    heldPeak = 0;
    for (int i = 0; i <= last && i * stride < frames; ++i) {
        const auto end = i == last ? frames : std::min(frames, (i + 1) * stride);
        const auto next = held[std::min(last, i + 1)];
        auto gain = std::max(held[i], next);
        if (loop && end >= loop)
            gain = std::max(gain, repeat);
        int peak = 0;
        for (int ch = 0; ch < channels; ++ch)
            for (int k = i * stride; k < end; ++k) {
                const auto sample = std::abs(static_cast<int>(samples[ch * frames + k]));
                if (!i && (!loop || k < loop)) {
                    // 最初 100 ms 内的补偿会随起音回落，不能把开头的补偿
                    // 和接近稳定段时才出现的峰值相乘。两者按同一帧计算。
                    const auto factor = held[0] + (next - held[0]) * (double(k) / stride);
                    heldPeak = std::max(heldPeak, factor * sample / 32768.);
                } else
                    peak = std::max(peak, sample);
            }
        heldPeak = std::max(heldPeak, gain * peak / 32768.);
    }
    measureOpening(samples, frames, channels, head);
    body.clear();
    if (loop && channels == 1)
        measureBody(samples, frames, loop, head);
}

// 采样首段的强弱并不代表连奏切入时的音量。加载时按实际包络累计，
// 只统计录音第一遍，循环从录音末尾才跳回 loop。短采样不推断缺失的稳定段。
void Response::measureOpening(const int16_t *samples, int frames, int channels, double head) {
    constexpr int stride = 2400;
    opening.fill(0);
    openingPeak = 0;
    if (head <= 1)
        return;
    const int count = std::min(blocks, frames / block);
    const auto levelAt = [&](double t) {
        const int n = static_cast<int>(t);
        return held[n] + (held[n + 1] - held[n]) * (t - n);
    };
    double sum = 0;
    for (int i = 0; i < count; ++i) {
        const int j = i * block / stride;
        int peak = 0;
        const double delta = (held[j + 1] - held[j]) / stride;
        for (int k = i * block; k < (i + 1) * block; ++k) {
            const double gain = held[j] + (k - j * stride) * delta;
            for (int ch = 0; ch < channels; ++ch) {
                const int sample = samples[frames * ch + k];
                peak = std::max(peak, std::abs(sample));
                const double value = sample * gain;
                sum += value * value;
            }
        }
        opening[i + 1] = static_cast<float>(sum / (head * channels * block));
        if (count >= earlyBlocks && i < earlyBlocks) {
            // 校音最多 100 音分，采样位置与包络进度相差不超过 7%。包含插值的
            // 相邻帧及这个区间内的包络折点，不使用几百毫秒后才到达的峰值。
            const auto from = std::max(0., (i * block - 1) * .93 / stride);
            const auto to = (i + 1) * block * 1.07 / stride;
            auto high = std::max(levelAt(from), levelAt(to));
            if (std::ceil(from) <= to)
                high = std::max(high, levelAt(std::ceil(from)));
            openingPeak = std::max(openingPeak, high * peak / 32768.);
        }
    }
}

double Response::lineGain(double entry, double ratio, double seconds, double limit) const {
    // 以原始音长和录音位置查询，暂停恢复不随偏移量重新校准。
    const auto at = entry ? entry * 200 : double(onset) / block;
    const auto begin = at + 2 * ratio;
    const auto end = at + std::clamp(seconds, .08, .14) * 200 * ratio;
    if (end > blocks || !opening[static_cast<int>(std::ceil(end))])
        return 1;
    const auto power = [&](double p) {
        const auto i = std::min(blocks - 1, static_cast<int>(p));
        return opening[i] + (opening[i + 1] - opening[i]) * (p - i);
    };
    const auto mean = (power(end) - power(begin)) / (end - begin);
    if (mean < 1e-5)
        return 1;
    // 以开头两个 100 ms 中更饱满的一段为参照，最多保留约 0.5 dB 的实音。
    const double ref = std::clamp(std::max(opening[20], opening[40] - opening[20]) / 20., 1., 1.12);
    const double adjust = std::clamp(1. + .86 * (std::sqrt(ref / mean) - 1.), .77, 1.3);
    // 240 ms 的修正段即使叠加 65 音分滑音、校音和插值仍在前 400 ms 内，
    // 才允许按起音段本身的峰值留余量。其余情况沿用整段上限。
    const bool early = openingPeak > 0 && (at + 50 * ratio) * 1.07 + .2 < earlyBlocks;
    const auto peak = early ? std::min(heldPeak, openingPeak) : heldPeak;
    return std::min(adjust, limit / peak);
}

// 只测原录音。比较稳定段内 40 ms 与邻近 240 ms 的功率，保留自然起伏和缓慢的强弱。
void Response::measureBody(const int16_t *pcm, int frames, int loop, double head) {
    if (frames < 32 * hop || frames > 48000 || loop < 16 * hop || frames - loop < 8 * hop || head <= 1)
        return;
    // 以 10 ms 为单位累计功率。最后一个分析窗按原路径继续读取循环段。
    const int n = frames / hop;
    std::vector<double> energy(n + 13);
    for (int i = 0; i < n + 12; ++i) {
        double power = 0;
        for (int k = i * hop; k < (i + 1) * hop; ++k) {
            const int at = k < frames ? k : loop + (k - frames) % (frames - loop);
            const double x = pcm[at];
            power += x * x;
        }
        energy[i + 1] = energy[i] + power / hop;
    }
    std::vector<float> changes(n + 2);
    for (int i = 0; i < 10; ++i)
        changes[i] = held[0] + (held[1] - held[0]) * (i * .1f);
    int count = 0;
    // 两个插值端点都要给原始峰值留出空间。
    const auto room = [&](int from, int until) {
        int high = 1;
        for (int k = from; k <= std::min(frames - 1, until); ++k)
            high = std::max(high, std::abs(int(pcm[k])));
        return heldPeak * 32768 / high;
    };
    for (int i = 10; i < n; ++i) {
        const auto power = [&](int radius) {
            const int a = std::max(8, i - radius), b = i + radius;
            return (energy[b] - energy[a]) / (b - a);
        };
        const double slow = power(12) + 1;
        const auto fast = power(2) + 1;
        const auto delta = 10 * std::log10(slow / fast);
        // 短时波动大或 80 ms 内功率相差一倍以上才计数。跳过起音，避免把慢弓当成突变。
        const double prev = (energy[i - 6] - energy[i - 10]) * .25 + 1;
        if (std::abs(delta) > 1.45 || (i >= 24 && (fast > 2 * prev || prev > 2 * fast)))
            ++count;
        // 保留 15% 的慢起伏和至少 0.4 dB 的细节，原谱渐强与收声在此之后独立计算。
        const auto base = 8.5 * std::log10((head + 1) / slow);
        const auto fine = .9 * (delta - std::clamp(delta, -.4, .4));
        const auto db = std::clamp(base + fine, -15., 7.);
        changes[i] = static_cast<float>(
            std::min(room((i - 1) * hop, (i + 1) * hop), std::pow(10., db / 20)));
    }
    if (count < 5)
        return;
    // 循环末尾与回到的录音位置共用增益。回环点可能落在两个控制点之间。
    const int index = loop / hop;
    const auto cap = static_cast<float>(room((n - 1) * hop, frames));
    changes[index] = std::min(changes[index], cap);
    changes[index + 1] = std::min(changes[index + 1], cap);
    body.swap(changes);
    const auto join = bodyGain(loop);
    body[n] = body[n + 1] = join;
}

std::vector<int16_t> resonance(const int16_t *pcm, int frames, double hz, double rms,
                               const Response &response) {
    constexpr int rate = 24000, width = 1200, hop = 600;
    if (frames < rate / 2 || frames > 2 * rate || rms < 1e-4 || hz < 80 || hz > 2400)
        return {};
    const auto level = [&](int frame) {
        const auto time = std::min(double(Response::last), frame / 2400.);
        const auto i = std::min(Response::last - 1, static_cast<int>(time));
        return response.level[i] + (response.level[i + 1] - response.level[i]) * (time - i);
    };
    // 原录音仍足够响时完全保留。只在木片自由衰减到较慢的共振尾音附近交接。
    // 扣除已有琴身补偿，连唱时的额外支撑和按谱制音仍由原包络控制。
    const auto tail = [&](int frame) {
        return .5 * rms * 32768 * std::exp(-.6 * frame / rate) / level(frame);
    };
    constexpr double tau = 6.283185307179586;
    const auto step = tau * hz / rate;
    for (int at = rate * 3 / 10; at + width < frames; at += hop) {
        double power = 0;
        for (int i = at - width; i < at + width; ++i)
            power += double(pcm[i]) * pcm[i];
        power /= 2 * width;
        const auto target = tail(at);
        if (power > target * target)
            continue;
        if (power < .5 * target * target)
            return {};

        // 用实际录音提取同相和正交分量。噪声、多音或已失谐时不延长。
        double cosine = 0, sine = 0;
        for (int i = at - width; i < at + width; ++i) {
            cosine += pcm[i] * std::cos(step * i);
            sine += pcm[i] * std::sin(step * i);
        }
        if (cosine * cosine + sine * sine < .88 * 2 * power * width * width)
            return {};
        const auto phase = std::atan2(sine, cosine);
        // 在注册时生成有限长度的衰减尾声，播放和定位走相同的分数帧插值。
        constexpr int size = 8 * rate;
        const int blend = std::min(2 * width, frames - at);
        std::vector<int16_t> out(size);
        std::copy_n(pcm, at - blend, out.begin());
        for (int i = at - blend; i < size; ++i) {
            const double fade = std::clamp(double(size - 1 - i) / (4 * rate), 0., 1.);
            double value = std::sqrt(2.) * tail(i) * std::cos(step * i - phase) * fade * fade;
            if (i < at + blend) {
                const double x = double(i - at + blend) / (2 * blend);
                value = pcm[i] + (value - pcm[i]) * x * x * (3 - 2 * x);
            }
            out[i] = static_cast<int16_t>(std::lround(value));
        }
        return out;
    }
    return {};
}

bool Motion::set(const float *pairs, int length) {
    if (!pairs || length != NS_LINE_POINTS * 2)
        return false;
    for (int i = 0; i <= last; ++i) {
        const double cents = pairs[2 * i], db = pairs[2 * i + 1];
        if (!(cents >= -65 && cents <= 65 && db >= -8 && db <= 2))
            return false;
        rate[i] = static_cast<float>(std::exp2(cents / 1200.));
        gain[i] = static_cast<float>(std::pow(10., db / 20.));
        peak = std::max(peak, gain[i]);
    }
    return true;
}

// 原声和已有琴身补偿可以承担一部分收声。只补足还缺的部分，按下去后不再
// 放开制音，避免重新激起琴弦。计算时包含移调速度，前 140 ms 留给触键。
bool Motion::damp(const float *db, int length, const Response &response, double support,
                  double seconds, double ratio) {
    if (!db || length != NS_LINE_POINTS || db[0] != 0)
        return false;
    const auto dt = seconds / last;
    double amount = 0;
    for (int i = 0; i <= last; ++i) {
        if (!(db[i] >= 0 && db[i] <= 8) || (i && db[i] < db[i - 1]))
            return false;
        const auto t = std::min(double(Response::last), dt * i * ratio * 10);
        const auto n = std::min(Response::last - 1, static_cast<int>(t));
        const auto sample = [&](const auto &values) {
            return values[n] + (values[n + 1] - values[n]) * (t - n);
        };
        const auto base = sample(response.level);
        const auto lift = base + (sample(response.masked) - base) * (support / 6);
        const auto natural = std::max(0., sample(response.lossDb) - 20 * std::log10(lift));
        if (dt * (i - 1) >= .14)
            amount = std::clamp(db[i] - natural, amount, std::min(6., amount + 60 * dt));
        gain[i] = static_cast<float>(std::pow(10., -amount / 20));
    }
    rate.fill(1);
    return true;
}

// 跳到音符内部时对分段线性的播放速率直接积分，再交给原有采样校音曲线。
double Motion::integral(double progress) const {
    const auto p = progress * last;
    const int end = std::min(last - 1, static_cast<int>(p));
    double sum = 0;
    for (int i = 0; i < end; ++i)
        sum += static_cast<double>(rate[i]) + rate[i + 1];
    return .5 * (sum + (rate[end] + at(rate, progress)) * (p - end)) / last;
}

bool Breath::set(double seconds, double db, unsigned rate) {
    if (seconds == 0 && db == 0)
        return true;
    if (!(seconds >= .005 && seconds <= .32 && db >= 0 && db <= 9))
        return false;
    frames = std::llround(seconds * rate);
    ramp = std::llround(std::min(.08, .7 * seconds) * rate);
    reduction = static_cast<float>(1 - std::pow(10., -db / 20));
    return true;
}

void Envelope::begin(const Response &response, ns_contour shape, unsigned rate, double phase,
                     double advance) {
    source = &response;
    position = std::min<double>(Response::last, phase / 2400);
    step = advance / 2400;
    soft = static_cast<float>(.34 * shape.softness);
    support = static_cast<float>(shape.support / 6);
    tail = std::llround(shape.after * rate);
    span = tail + std::llround(shape.before * rate);
}
void Envelope::connect(const Response &response, ns_line line, unsigned rate, double phase,
                       double advance, uint64_t offset, uint64_t length) {
    begin(response, {0, line.before, line.after, 0}, rate, phase, advance);
    age = offset;
    relax = 1.f / (.12f * rate);
    attack = std::llround(line.attack * rate);
    follow(offset, length);
    endChange = static_cast<float>(std::pow(10., line.end_db / 20) - 1);
}
} // namespace lead
