#pragma once
#include <array>
#include <limits>

// 只使用 220 Hz 的单一正弦检验速率。由相邻上升过零点估计频率，
// 测量完全独立于被测代码对控制点的插值和相位计算。
static double motionCents(const std::vector<float> &out, int rate, double start, double end) {
    int count = 0;
    double first = 0, last = 0;
    for (int i = static_cast<int>(start * rate) + 1; i < end * rate; i++) {
        const double l = out[2 * i - 2], r = out[2 * i];
        if (l < 0 && r >= 0) {
            last = i - r / (r - l);
            if (!count++)
                first = last;
        }
    }
    CHECK(count > 10);
    return 1200 * std::log2((count - 1) * rate / (last - first) / 220);
}

// 固定音高、音量周期性变化的单音。保留轻微起伏，过大的波动不能盖过运弓。
static void recordedSwell() {
    constexpr int rate = 48000;
    const auto play = [](double depth, bool mono) {
        auto *e = ns_create(NS_AUDIO_ABI, rate);
        std::vector<int16_t> wave(48000);
        for (int i = 0; i < 24000; ++i) {
            const auto angle = 6.283185307179586 * i / 24000;
            wave[i] = std::lround(7000 * std::sin(220 * angle) * (1 + depth * std::sin(6 * angle)));
        }
        // 左右声道完全相同的录音作为对照，校准仅用于单声道循环采样。
        std::copy_n(wave.begin(), 24000, wave.begin() + 24000);
        CHECK(ns_zone(e, wave.data(), 24000, mono ? 1 : 2, 12000, 220) == 0);
        CHECK(ns_send_line(e, {NS_NOTE, 1, 0, 57, 0, 0, 1.95, 0, 75}, .11,
                           {0, .005, 0, .04, 0}));
        std::vector<float> out(rate * 4);
        ns_render(e, out.data(), 2 * rate);
        CHECK(!ns_read(e).voices && ns_read(e).peak < .86);
        ns_destroy(e);
        return out;
    };
    const auto spread = [](const std::vector<float> &out, int start) {
        double low = 1e6, high = 0;
        for (int i = start; i < start + rate / 2; i += rate / 100) {
            double power = 0;
            for (int k = i; k < i + rate / 25; ++k)
                power += out[2 * k] * out[2 * k];
            low = std::min(low, power);
            high = std::max(high, power);
        }
        return 10 * std::log10(high / low);
    };
    const auto raw = play(.45, false), balanced = play(.45, true);
    CHECK(std::equal(raw.begin(), raw.begin() + 2 * rate / 10, balanced.begin()));
    for (int start : {rate / 3, rate * 4 / 3}) {
        CHECK(spread(balanced, start) < spread(raw, start) - 2);
        CHECK(spread(balanced, start) > 1);
        const auto from = start / double(rate);
        CHECK(std::abs(motionCents(balanced, rate, from, from + .4)) < .05);
    }
    CHECK(play(.035, true) == play(.035, false));
}

static void motionTest() {
    recordedSwell();
    std::vector<int16_t> sample(12000);
    for (int i = 0; i < 12000; i++)
        sample[i] = std::lround(4800 * std::sin(6.283185307179586 * 220 * i / 24000));
    const ns_line line{.11, .024, 0, .04, 0};
    for (int rate : {32000, 44100, 48000, 96000}) {
        const auto play = [&](double offset, bool retime) {
            auto *e = ns_create(NS_AUDIO_ABI, rate);
            CHECK(ns_zone(e, sample.data(), sample.size(), 1, 2400, 220) == 0);
            const double tuning[] = {0, 0, .22, 0, .36, 0};
            CHECK(ns_tuning(e, 0, tuning, 3));
            const ns_command cmd{NS_NOTE, 1, 0, 57, 0, 0, .8 - offset, offset, 65};
            std::array<float, 2 * NS_LINE_POINTS> points{};
            for (int i = 0; i < NS_LINE_POINTS; i++) {
                points[2 * i] = i <= 6   ? -48.f
                                : i < 10 ? (i - 10) * 12.f
                                : i < 17 ? 0.f
                                         : std::min(18.f, (i - 17) * 6.f);
                points[2 * i + 1] = i < 12 ? 0 : -4;
            }
            auto invalid = points;
            for (float bad : {-66.f, 66.f, std::numeric_limits<float>::quiet_NaN()}) {
                invalid[10] = bad;
                CHECK(!ns_send_line_motion(e, cmd, .09, line, invalid.data(), invalid.size()));
            }
            CHECK(!ns_send_line_motion(e, cmd, .09, line, nullptr, points.size()));
            CHECK(!ns_send_line_motion(e, cmd, .09, line, points.data(), points.size() - 1));
            CHECK(ns_send_line_motion(e, cmd, .09, line, points.data(), points.size()));
            points.fill(0); // 入队后不允许再读调用方的内存。
            std::vector<float> output(2 * rate);
            const int split = rate / 4;
            ns_render(e, output.data(), split);
            if (retime)
                CHECK(ns_send(e, {NS_RETIME, 1, 0, 0, 0, .93}));
            ns_render(e, output.data() + 2 * split, rate - split);
            CHECK(ns_read(e).started == 1 && ns_read(e).voices == 0);
            ns_destroy(e);
            return output;
        };
        const auto full = play(0, false), seek = play(.23, false), changed = play(0, true);
        CHECK(std::abs(motionCents(full, rate, .04, .18) + 48) < .2);
        CHECK(std::abs(motionCents(full, rate, .4, .54)) < .2);
        CHECK(std::abs(motionCents(full, rate, .69, .79) - 18) < .2);
        for (int i = rate / 100; i < rate * .59; ++i)
            CHECK(std::abs(full[2 * (i + 23 * rate / 100)] - seek[i * 2]) < 1e-5);
        CHECK(std::equal(full.begin(), full.begin() + rate / 2 + 2, changed.begin()));
        CHECK(std::abs(motionCents(changed, rate, .81, .91) - 18) < .2);
    }
    std::puts("PASS: expressive pitch, phase, retime, loop, validation and ownership at 4 rates");
}

// 同一制音请求。稳定的测试音须逐步收弱，已自然衰减的音不能再压一次。
static void dampingTest() {
    for (int rate : {32000, 44100, 48000, 96000}) {
        const auto play = [&](double loss, bool damp, double offset, bool retime) {
            auto *e = ns_create(NS_AUDIO_ABI, rate);
            std::vector<int16_t> raw(24000);
            for (int i = 0; i < 24000; ++i)
                raw[i] = static_cast<int16_t>(std::lround(18000 * std::exp(-loss * i / 24000)));
            CHECK(ns_zone(e, raw.data(), 24000, 1, 0, 220) == 0);
            ns_expression phrase{};
            phrase.struck = {.25, 0, .03, 0};
            ns_command cmd{NS_NOTE, 1, 0, 57, 0, 0, .6 - offset, offset, 70};
            std::array<float, NS_LINE_POINTS> curve{};
            for (int i = 0; i < NS_LINE_POINTS; ++i)
                curve[i] = std::clamp(.5f * (i - 8), 0.f, 5.f);
            if (damp) {
                phrase.motion = curve.data();
                phrase.length = NS_LINE_POINTS - 1;
                CHECK(!ns_send_expression(e, cmd, .11, phrase));
                phrase.length++;
                for (float bad : {-1.f, 1.f, 11.f, std::numeric_limits<float>::quiet_NaN()}) {
                    curve[19] = bad;
                    CHECK(!ns_send_expression(e, cmd, .11, phrase));
                }
                curve[19] = 5;
            }
            CHECK(ns_send_expression(e, cmd, .11, phrase));
            curve.fill(0);
            std::vector<float> out(rate * 2);
            const int split = rate * 3 / 10;
            ns_render(e, out.data(), split);
            if (retime)
                CHECK(ns_send(e, {NS_RETIME, 1, 0, 0, 0, .9}));
            ns_render(e, out.data() + split * 2, rate - split);
            CHECK(ns_read(e).voices == 0 && ns_read(e).dropped == 0);
            ns_destroy(e);
            return out;
        };
        const auto dry = play(0, false, 0, false), soft = play(0, true, 0, false);
        CHECK(std::equal(soft.begin(), soft.begin() + rate / 3, dry.begin()));
        CHECK(std::abs(20 * std::log10(soft[rate] / dry[rate]) + 5) < .001);
        const auto resumed = play(0, true, .3, false), slower = play(0, true, 0, true);
        const int at = 2 * (rate * 3 / 10);
        CHECK(std::abs(slower[at] - soft[at]) < 1e-6);
        CHECK(std::abs(slower[rate] - soft[rate * 4 / 5]) < 1e-6);
        for (int i = rate / 50; i < rate / 2; ++i)
            CHECK(std::abs(resumed[i] - soft[at + i]) < 1e-6);
        CHECK(play(8, true, 0, false) == play(8, false, 0, false));
    }
}

// 直流校验信号隔离增益变化。收声途中缩短或延长剩余时值，
// 同一乐谱进度的增益应一致，续播直接进入相应的收声位置。
static void breathTest() {
    std::vector<int16_t> wave(24000, 8192);
    for (int rate : {32000, 44100, 48000, 96000})
        for (bool line : {false, true}) {
            const auto play = [&](double offset, double speed) {
                auto *e = ns_create(NS_AUDIO_ABI, rate);
                CHECK(ns_zone(e, wave.data(), wave.size(), 1, 0, 220) == 0);
                ns_command cmd{NS_NOTE, 1, 0, 57, 0, 0, .5 - offset, offset, 65};
                ns_expression shape{};
                if (line)
                    shape.line = {0, .01, 0, .022, 0};
                else
                    shape.struck = {.2, 0, .022, 0};
                for (double bad : {-.1, .6, std::numeric_limits<double>::quiet_NaN()}) {
                    shape.breath = bad;
                    CHECK(!ns_send_expression(e, cmd, .08, shape));
                }
                shape.breath = .16;
                for (double bad : {-2., 12., std::numeric_limits<double>::quiet_NaN()}) {
                    shape.drop_db = bad;
                    CHECK(!ns_send_expression(e, cmd, .08, shape));
                }
                shape.drop_db = 8;
                CHECK(ns_send_expression(e, cmd, .08, shape));
                std::vector<float> out(rate * 2);
                const int split = rate * 38 / 100;
                ns_render(e, out.data(), split);
                if (speed != 1)
                    CHECK(ns_send(e, {NS_RETIME, 1, 0, 0, 0, .38 + .12 / speed}));
                ns_render(e, out.data() + split * 2, rate - split);
                CHECK(ns_read(e).voices == 0);
                ns_destroy(e);
                return out;
            };
            const auto full = play(0, 1), jump = play(.36, 1);
            CHECK(std::abs(20 * std::log10(full[2 * rate * 48 / 100] / full[2 * rate * 32 / 100]) + 8) <
                  .001);
            for (int i = rate / 100; i < rate * 14 / 100; i++)
                CHECK(std::abs(jump[2 * i] - full[2 * (i + rate * 36 / 100)]) < 1e-6);
            for (double speed : {.5, 2.}) {
                const auto changed = play(0, speed);
                const int split = rate * 38 / 100;
                for (int i = 0; i < rate / 10; i += 2)
                    CHECK(std::abs(changed[2 * (split + int(i / speed))] - full[2 * (split + i)]) <
                          1e-6);
            }
        }
    std::puts("PASS: breath position, seek, speed change, validation and 4 rates");
}

// 让单一校验音的基频和二次泛音同时以 5 Hz 轻微摆动。
// 在有表情曲线时只抵消部分摆动，跳至校音段和循环段都不应换相位。
static void recordedMotionTest() {
    constexpr int frames = 24000, loop = 19200;
    const double tau = 6.283185307179586;
    std::vector<int16_t> steadyLoop(frames), movingLoop(frames);
    for (int i = 0; i < frames; ++i) {
        const double t = double(i) / frames;
        const auto value = [&](double phase) {
            return std::lround(7000 * std::sin(phase) + 1400 * std::sin(2 * phase));
        };
        const auto phase = tau * 220 * t;
        movingLoop[i] = value(phase + .36 * (1 - std::cos(tau * 5 * t)));
        steadyLoop[i] = i < loop ? movingLoop[i] : value(phase);
    }
    for (int rate : {32000, 44100, 48000, 96000}) {
        auto sample = steadyLoop;
        const auto render = [&](bool calibrated, bool motion, double offset = 0, int repeat = loop) {
            auto *e = ns_create(NS_AUDIO_ABI, rate);
            CHECK(ns_zone(e, sample.data(), frames, 1, repeat, 220) == 0);
            double tune[] = {0, 0, double(repeat) / frames, 0};
            CHECK(!ns_line_tuning(e, 0, nullptr, 2));
            CHECK(!ns_line_tuning(e, 0, tune, 65));
            CHECK(!ns_line_tuning(e, 1, tune, 2));
            if (calibrated)
                CHECK(ns_line_tuning(e, 0, tune, 2));
            else
                CHECK(ns_tuning(e, 0, tune, 2));
            const ns_line line{0, .005, 0, .04, 0};
            const ns_command cmd{NS_NOTE, 1, 0, 57, 0, 0, 1.36 - offset, offset, 65};
            std::array<float, 2 * NS_LINE_POINTS> points{};
            if (motion)
                CHECK(ns_send_line_motion(e, cmd, .08, line, points.data(), points.size()));
            else
                CHECK(ns_send_line(e, cmd, .08, line));
            std::vector<float> y(3 * rate);
            ns_render(e, y.data(), y.size() / 2);
            CHECK(ns_read(e).voices == 0);
            CHECK(!ns_line_tuning(e, 0, tune, 2));
            ns_destroy(e);
            return y;
        };
        const auto plain = render(false, false);
        CHECK(plain == render(true, false));
        CHECK(plain == render(false, true));
        CHECK(render(true, true, 0, 1440) == render(false, true, 0, 1440));
        const auto steady = render(true, true);
        for (int k = 0; k < 7; k++) {
            const double start = .02 + k * .1, end = start + .06;
            const double original = motionCents(plain, rate, start, end);
            const double voiced = motionCents(steady, rate, start, end);
            CHECK(std::abs(original) > 10 && voiced / original > .2 && voiced / original < .55);
        }
        CHECK(std::abs(motionCents(steady, rate, .91, 1.25)) < .05);
        for (double offset : {.29, 1.06}) {
            const auto from = render(true, true, offset);
            const auto skip = std::lround(offset * rate);
            for (int i = rate / 100; i < rate * 1.35 - skip; ++i)
                CHECK(std::abs(from[2 * i] - steady[2 * (i + skip)]) < 1.e-5);
        }

        // 同一音头，只有最后 200 ms 多了一次摆动。循环内保留部分变化，
        // 每次回到起点时的相位和整圈时长都不能变。
        sample = movingLoop;
        const auto raw = render(true, false);
        const auto corrected = render(true, true);
        CHECK(raw == render(false, false));
        CHECK(std::equal(corrected.begin(), corrected.begin() + rate, steady.begin()));
        for (int k = 0; k < 5; ++k) {
            const auto a = .82 + k * .1, b = a + .06;
            const auto cents = motionCents(raw, rate, a, b);
            const auto ratio = motionCents(corrected, rate, a, b) / cents;
            CHECK(std::abs(cents) > 10 && ratio > .25 && ratio < .62);
        }
        const auto skip = std::lround(1.13 * rate);
        const auto from = render(true, true, 1.13);
        for (int i = rate / 100; i < rate * 1.35 - skip; ++i)
            CHECK(std::abs(from[2 * i] - corrected[2 * (i + skip)]) < 1.e-5);
        // 只有一个过短的循环时不应用回环调整。
        CHECK(render(false, true, 0, frames - 1100) == render(false, false, 0, frames - 1100));
    }
    std::puts("PASS: sample vibrato, unmodified plain notes, seek and loop at 4 rates");
}

// 220 Hz 的固定测试音，第二谐波每 200 毫秒多一圈或少一圈。
// 用实际输出做整周期相关，分别确认基音、第二谐波和第三谐波仍然存在。
static void splitPartialTest() {
    constexpr double tau = 6.283185307179586;
    for (int direction : {-1, 1}) {
        const double hz = 220 + direction * 1.6;
        const auto render = [&](int rate, bool voiced, bool motion, bool third, double offset = 0.) {
            auto *e = ns_create(NS_AUDIO_ABI, rate);
            std::vector<int16_t> pcm(24000);
            for (int i = 0; i < 24000; ++i) {
                const auto t = tau * i / 24000;
                pcm[i] = std::lround(2400 * std::sin(t * 220) +
                                     7500 * std::sin(t * (440 + 5 * direction)) +
                                     (third ? 2600 * std::sin(t * 660) : 0));
            }
            CHECK(ns_zone(e, pcm.data(), 24000, 1, 19200, hz) == 0);
            const double tune[] = {0, 0, .8, 0};
            CHECK(voiced ? ns_line_tuning(e, 0, tune, 2) : ns_tuning(e, 0, tune, 2));
            const ns_line line{0, .005, 0, .04, 0};
            const ns_command note{NS_NOTE, 1, 0, 57, 0, 0, 1.65 - offset, offset, 65};
            std::array<float, 2 * NS_LINE_POINTS> flat{};
            if (motion)
                CHECK(ns_send_line_motion(e, note, .08, line, flat.data(), flat.size()));
            else
                CHECK(ns_send_line(e, note, .08, line));
            std::vector<float> out(4 * rate);
            ns_render(e, out.data(), 2 * rate);
            CHECK(!ns_read(e).voices && !ns_read(e).dropped);
            ns_destroy(e);
            return out;
        };
        for (int rate : {32000, 44100, 48000, 96000}) {
            const auto energy = [&](const std::vector<float> &out, int frequency) {
                double x = 0, y = 0;
                for (int i = rate; i < rate + rate * 2 / 5; ++i) {
                    const auto phase = tau * i * frequency / rate;
                    x += out[2 * i] * std::cos(phase);
                    y += out[2 * i] * std::sin(phase);
                }
                return std::hypot(x, y) / rate;
            };
            const auto raw = render(rate, false, false, true);
            CHECK(raw == render(rate, true, false, true));
            const auto line = render(rate, true, true, true);
            const auto peak = energy(line, 440);
            CHECK(peak > .01 && energy(line, 220) > .22 * peak && energy(line, 660) > .22 * peak);
            CHECK(energy(line, 440 + 5 * direction) < .02 * peak);
            // 缺少独立的第三谐波时不能重排第二谐波。
            const auto uncertain = render(rate, true, true, false);
            CHECK(energy(uncertain, 440) < .7 * peak);
            for (double offset : {.31, 1.07}) {
                const auto from = render(rate, true, true, true, offset);
                const int skip = std::lround(offset * rate);
                for (int i = rate / 100; i < 1.64 * rate - skip; ++i)
                    CHECK(std::abs(from[2 * i] - line[2 * (i + skip)]) < 1.e-5);
            }
        }
    }
    std::puts("PASS: split partials, fallback, unmodified plain notes and seek at 4 rates");
}
