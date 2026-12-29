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

static void motionTest() {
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
