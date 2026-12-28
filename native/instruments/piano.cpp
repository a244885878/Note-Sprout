#include "piano.h"
#include "audio.h"
#include <algorithm>
#include <cmath>

namespace piano {
void Damper::release(float position, unsigned rate, float &fade) {
    if (position >= 1) {
        // 从半踏加深到全踏时保留当前余量，不能重新出现音头。
        caught = caught || fade > 0;
        fade = loss = 0;
        return;
    }
    if (position <= 0) {
        fade = 1.f / (rate * 0.11f);
        loss = 0;
        return;
    }
    // 踏板越深，阻尼越小。常量项让末端在有限时间内归零，比例项
    // 保留先快后慢的收音。每次变动只重新计算系数，不重置振幅。
    const double p = std::clamp(static_cast<double>(position), 0.001, 0.95);
    const double duration = 0.11 + 0.38 * p / (1 - p);
    const double slope = 2 * p;
    loss = static_cast<float>(slope / (duration * rate));
    fade = static_cast<float>(loss / std::expm1(slope));
}
bool Sample::setup(const double *pairs, int count, const int16_t *data, int frames, int channels,
                   int loop) {
    if (count < 0 || count > 64 || (count && !pairs))
        return false;
    std::vector<Point> points;
    for (int i = 0; i < count; ++i) {
        const double frame = pairs[i * 2] * 24000, cents = pairs[i * 2 + 1];
        if (!(frame >= 0 && frame <= frames && cents >= -100 && cents <= 100))
            return false;
        const double ratio = std::exp2(cents / 1200.);
        double phase = frame * ratio;
        if (points.empty() && frame > 0) {
            points.push_back({0, ratio, 0, 0});
        } else if (!points.empty()) {
            auto &last = points.back();
            if (frame - last.frame < 1)
                return false;
            last.slope = (ratio - last.ratio) / (frame - last.frame);
            phase = last.position(frame);
        }
        points.push_back({frame, ratio, 0, phase});
    }
    curve.swap(points);

    // 避开起音，用两段等长的琴身估计能量下降速度。尾音比琴身衰减慢，
    // 限制外推范围，弱音或颤动不致导致循环段越来越响。
    loss = 0;
    if (loop > 0) {
        const auto energy = [&](int start) {
            double sum = 1;
            for (int ch = 0; ch < channels; ++ch)
                for (int i = start; i < start + loop * 22 / 100; ++i) {
                    const double v = data[frames * ch + i];
                    sum += v * v;
                }
            return sum;
        };
        const double db = 10 * std::log10(energy(loop / 5) / energy(loop * 3 / 4));
        const double slope = db * 24000 / (0.55 * loop);
        loss = std::clamp(0.55 * slope, 3., 12.) * std::log(10.) / 20;
    }
    return true;
}

void Sustain::begin(const Sample &sample, int profile, int loop, unsigned rate, double &phase,
                    double &step, double &level) {
    if ((profile & NS_DECAY) && sample.loss) {
        const auto after = (phase - loop) / step;
        if (after > 0)
            level *= std::exp(-sample.loss * after / rate);
        else
            delay = static_cast<uint64_t>(std::ceil(-after));
        fade = std::exp(-sample.loss / rate);
    }
    if (!(profile & NS_TUNE) || sample.curve.empty())
        return;
    time = phase;
    segment = sample.curve.data();
    last = &sample.curve.back();
    while (segment != last && (segment + 1)->frame <= time)
        ++segment;
    phase = segment->position(time);
    if (segment == last) {
        step *= segment->ratio;
        segment = nullptr;
    }
}
} // namespace piano
