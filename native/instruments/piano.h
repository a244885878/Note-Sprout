#pragma once
#include <cstdint>
#include <vector>

namespace piano {
struct Damper {
    float depth = 0, loss = 0;
    bool caught = false;
    void release(float position, unsigned rate, float &fade);
};
// 以 24 kHz 录音的原始帧为自变量。phase 是播放速率对原始帧的积分，
// 跳转时可直接恢复同一位置，不用从头运行振荡器或逐次累加循环次数。
struct Point {
    double frame, ratio, slope, phase;
    double position(double time) const {
        const auto delta = time - frame;
        return phase + delta * (ratio + 0.5 * slope * delta);
    }
};
struct Sample {
    std::vector<Point> curve;
    double loss = 0;
    static constexpr int headFrames = 140 * 24;
    std::vector<int16_t> head;
    double headPeak = 0;
    void prepareHead(const int16_t *data, int frames, int channels, int loop, double hz);
    bool setup(const double *pairs, int count, const int16_t *data, int frames, int channels, int loop);
};
struct Sustain {
    const Point *segment = nullptr, *last = nullptr;
    double time = 0, fade = 1;
    uint64_t delay = 0;
    void begin(const Sample &sample, int profile, int loop, unsigned rate, double &phase, double &step,
               double &level);
    void advance(double &phase, double &step, double &level, double ratio = 1) {
        if (segment) {
            time += step * ratio;
            while (segment != last && (segment + 1)->frame <= time)
                ++segment;
            phase = segment->position(time);
            if (segment == last) {
                step *= segment->ratio;
                segment = nullptr;
            }
        } else {
            phase += step * ratio;
        }
        if (delay)
            --delay;
        else
            level *= fade;
    }
};
} // namespace piano
