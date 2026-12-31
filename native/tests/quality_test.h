#pragma once

// 合成互不重合的标记频率，直接检查渲染 PCM。合法泛音要保留，
// 变调产生的频谱镜像、超出设备带宽后折回来的假音要抑制。
static void quality() {
    constexpr double tau = 6.283185307179586;
    for (int rate : {32000, 44100, 48000, 96000}) {
        for (double speed : {.5, 1., 2., 4.}) {
            constexpr int length = 24000;
            std::vector<int16_t> wave(length * 2);
            // 左声道 6 kHz，右声道 1 kHz，整圈末尾与 100 ms 处同相。
            for (int i = 0; i < length; ++i) {
                wave[i] = std::lround(9000 * std::sin(tau * 6000 * i / 24000));
                wave[length + i] = std::lround(8000 * std::cos(tau * 1000 * i / 24000));
            }
            auto *engine = ns_create(NS_AUDIO_ABI, rate);
            CHECK(ns_zone(engine, wave.data(), length, 2, 2400, 440 / speed) == 0);
            CHECK(ns_send(engine, {NS_NOTE, 1, 0, 69, 0, 0, 1.4, 0, 100}));
            std::vector<float> pcm(rate * 2);
            ns_render(engine, pcm.data(), rate);
            CHECK(ns_read(engine).started == 1 && !ns_read(engine).dropped);
            ns_destroy(engine);
            auto peak = [&](int channel, double hz) {
                double a = 0, b = 0;
                for (int i = rate / 10; i < rate; ++i) {
                    const float sample = pcm[2 * i + channel];
                    CHECK(std::isfinite(sample));
                    a += sample * std::cos(tau * hz * i / rate);
                    b += sample * std::sin(tau * hz * i / rate);
                }
                return 2 * std::hypot(a, b) / (rate - rate / 10);
            };
            const double gain = .65 * .62 / 32768.;
            CHECK(std::abs(peak(1, speed * 1000) / (8000 * gain) - 1) < .005);
            if (6000 * speed <= rate * .375)
                CHECK(std::abs(peak(0, speed * 6000) / (9000 * gain) - 1) < .035);
            if (6000 * speed > rate * .5)
                CHECK(peak(0, speed * 6000) < 9000 * gain * .01);
            if (18000 * speed < rate * .5)
                CHECK(peak(0, speed * 18000) < 9000 * gain * .001);
            CHECK(peak(0, speed * 1000) < 9000 * gain * .001);
        }
    }

    // 极短采样接缝不能串入相邻声道，也不能在每次回环时再读到开头的脉冲。
    for (int period : {1, 2, 9, 31, 67}) {
        const int length = period + 1;
        std::vector<int16_t> wave(2 * length);
        wave[0] = 30000;
        std::fill(wave.begin() + length, wave.end(), -6000);
        for (double hz : {110., 523.25}) {
            auto *e = ns_create(NS_AUDIO_ABI, 44100);
            CHECK(ns_zone(e, wave.data(), length, 2, 1, hz) == 0);
            CHECK(ns_send(e, {NS_NOTE, 1, 0, 69, 0, 0, .3, .4, 100}));
            float pcm[2 * 512]{};
            ns_render(e, pcm, 512);
            for (int i = 256; i < 512; ++i) {
                CHECK(pcm[2 * i] == 0);
                CHECK(std::abs(pcm[2 * i + 1] + 6000 * .65 * .62 / 32768.) < 1e-6);
            }
            ns_destroy(e);
        }
    }
    std::puts("PASS: resampling, transposition, short loops and channel boundaries");
}

// 最高合法频率、起始步长跨档的校音和半帧波峰，分别验证三种不同的边界。
static void spectralEdges() {
    constexpr double tau = 6.283185307179586;
    for (double speed : {3., 3.68, 3.68001, 6.}) {
        std::vector<int16_t> pcm(48000);
        const double source = 9000. / speed;
        for (int i = 0; i < int(pcm.size()); ++i)
            pcm[i] = std::lround(12000 * std::sin(tau * source * i / 24000));
        auto *e = ns_create(NS_AUDIO_ABI, 48000);
        CHECK(ns_zone(e, pcm.data(), pcm.size(), 1, 0, 220 / speed) == 0);
        CHECK(ns_send(e, {NS_NOTE, 1, 0, 69, 0, 0, .3, 0, 100}));
        std::vector<float> out(9600 * 2);
        ns_render(e, out.data(), 9600);
        double dot = 0;
        for (int i = 480; i < 7200; ++i)
            dot += out[2 * i] * std::sin(tau * 18000 * i / 48000);
        const double level = dot * 2 / (7200 - 480) / (12000 * .65 * .62 / 32768.);
        CHECK(std::abs(level - 1) < .035);
        ns_destroy(e);
    }
    {
        auto *e = ns_create(NS_AUDIO_ABI, 32000);
        std::vector<int16_t> pcm(24000);
        for (int i = 0; i < int(pcm.size()); ++i)
            pcm[i] = std::lround(14000 * std::sin(tau * 11500 * i / 24000));
        const double curve[] = {0, 1200 * std::log2(18. / 17)};
        CHECK(ns_zone(e, pcm.data(), pcm.size(), 1, 0, 330) == 0);
        CHECK(ns_piano(e, 0, curve, 1));
        CHECK(ns_send(e, {NS_PROFILE, 0, NS_TUNE}));
        CHECK(ns_send(e, {NS_NOTE, 1, 0, 69, 0, 0, .3, 0, 100}));
        std::vector<float> out(6400 * 2);
        ns_render(e, out.data(), 6400);
        float peak = 0;
        for (int i = 640; i < 6400; ++i)
            peak = std::max(peak, std::abs(out[2 * i]));
        CHECK(peak < .003);
        ns_destroy(e);
    }
    {
        auto *e = ns_create(NS_AUDIO_ABI, 48000);
        std::vector<int16_t> pcm(24000);
        for (int i = 0; i < int(pcm.size()); ++i)
            pcm[i] = i % 4 < 2 ? 32767 : -32767;
        CHECK(ns_zone(e, pcm.data(), pcm.size(), 1, 12000, 440) == 0);
        CHECK(ns_send(e, {NS_GAIN, 0, 0, 0, 0, 0, 0, 0, 1}));
        CHECK(ns_send_line(e, {NS_NOTE, 1, 0, 69, 0, 0, .6, 0, 127}, .1, {0, .005, 0, .04, 0}));
        std::vector<float> out(48000);
        ns_render(e, out.data(), 24000);
        const auto peak = ns_read(e).peak;
        CHECK(peak > .7 && peak < .81);
        ns_destroy(e);
    }
}

// 两个同相保持音在交接时叠在伴奏强拍上。左右声道同增益，非交接段不压低。
static void leadHeadroom() {
    for (int rate : {32000, 44100, 48000, 96000}) {
        std::vector<int16_t> sample(12000);
        for (int i = 0; i < int(sample.size()); ++i) {
            const double x = 6.283185307179586 * i / 240;
            sample[i] = std::lround(1900 * std::cos(x) + 25500 * std::pow(std::cos(x), 80));
        }
        std::vector<int16_t> bed(22050);
        // 交错右声道在 220 ms 和 320 ms 处各有一个瞬态，左声道无伴奏。
        for (int i : {4851, 7056})
            for (int j = -16; j <= 16; ++j)
                bed[2 * (i + j) + 1] = 22500;
        const auto render = [&](bool band, int block, double attack) {
            auto *e = ns_create(NS_AUDIO_ABI, rate);
            CHECK(ns_zone(e, sample.data(), sample.size(), 1, 0, 440) == 0);
            const bool record = band && block == 2043;
            if (record)
                CHECK(ns_capture_begin(e));
            if (band) {
                CHECK(ns_pcm(e, bed.data(), bed.size() / 2));
                CHECK(ns_send(e, {NS_BACKING, 0, 0, 0, 0, 0, .5}));
            }
            CHECK(ns_send_line(e, {NS_NOTE, 1, 0, 69, 0, 0, .2, 0, 80}, .18,
                               {0, .005, 0, .04, 0}));
            CHECK(ns_send_line(e, {NS_NOTE, 2, 0, 69, 0, .2, .2, 0, 80}, .18,
                               {0, attack, 0, .04, 0}));
            std::vector<float> pcm(rate);
            for (int i = 0; i < rate / 2; i += block)
                ns_render(e, pcm.data() + 2 * i, std::min(block, rate / 2 - i));
            CHECK(ns_read(e).started == 2 && !ns_read(e).dropped && !ns_read(e).voices);
            if (record) {
                const auto take = ns_capture_pending(e);
                CHECK(take.frames == unsigned(rate / 2) && take.events == 3);
                std::vector<float> raw(take.frames * NS_TAKE_CHANNELS);
                double events[3 * NS_TAKE_FIELDS]{};
                CHECK(ns_capture_pull(e, raw.data(), take.frames, events, take.events));
                for (unsigned i = 0; i < take.frames; ++i) {
                    CHECK(raw[4 * i] == raw[4 * i + 1] && raw[4 * i + 2] == 0);
                    for (int ch = 0; ch < 2; ++ch) {
                        const auto sum = raw[4 * i + ch] + raw[4 * i + 2 + ch];
                        CHECK(std::abs(pcm[2 * i + ch] - .65f * sum) < 1e-6);
                    }
                }
                CHECK(ns_capture_end(e));
                float next[2]{};
                ns_render(e, next, 1);
                CHECK(ns_capture_clear(e));
            }
            ns_destroy(e);
            return pcm;
        };
        for (const double attack : {.04, .032, .016, .005}) {
            const auto dry = render(false, 512, attack), mix = render(true, 512, attack);
            CHECK(mix == render(true, 193, attack));
            CHECK(mix == render(true, 2043, attack));
            const auto join = 2 * (rate * 22 / 100);
            const auto body = 2 * (rate * 32 / 100);
            CHECK(*std::max_element(mix.begin(), mix.end()) <= .911f);
            for (const auto pos : {join, body}) {
                // 控制的是交接处的叠加峰值，保留伴奏原值和实际强音。
                CHECK(mix[pos + 1] > .89f && mix[pos] < dry[pos]);
                CHECK(std::abs(mix[pos + 1] - mix[pos] - 22500 * .65 / 32768.) < 1e-6);
            }
            // 第一个强拍之前及另一强拍之后不整体压低主奏。
            CHECK(std::equal(mix.begin(), mix.begin() + 2 * rate / 8, dry.begin()));
            const auto end = 2 * (rate * 39 / 100);
            CHECK(std::equal(mix.begin() + end, mix.end(), dry.begin() + end));
        }
    }
    std::puts("PASS: lead overlap, independent backing, headroom and block boundaries");
}

// 接缝前的采样和环内不同，第二圈的重建峰值可能大于第一圈。
static void seamPeak() {
    const int16_t data[] = {32767, 32767, 32767, -32767};
    for (int voices : {1, 2}) {
        auto *e = ns_create(NS_AUDIO_ABI, 48000);
        CHECK(ns_zone(e, data, 4, 1, 1, 440) == 0);
        if (voices == 1)
            CHECK(ns_send(e, {NS_GAIN, 0, 0, 0, 0, 0, 0, 0, 1}));
        for (int i = 0; i < voices; ++i)
            CHECK(ns_send_line(e, {NS_NOTE, unsigned(i + 1), 0, 69, 0, 0, .3, 0, 127}, .1,
                               {0, .005, 0, .04, 0}));
        std::vector<float> out(24000);
        ns_render(e, out.data(), out.size() / 2);
        const auto peak = ns_read(e).peak;
        const auto expected = voices == 1 ? .8f : .91f;
        CHECK(std::abs(peak - expected) < .001f);
        ns_destroy(e);
    }
}

// 本机扩展音色的后段渐强也要按采样间的峰值留余量。
static void localPeak() {
    auto *e = ns_create(NS_AUDIO_ABI, 48000);
    std::vector<int16_t> pcm(9600);
    for (int i = 0; i < int(pcm.size()); ++i)
        pcm[i] = (i < 4800 ? 3276 : 32767) * (i % 4 < 2 ? 1 : -1);
    const auto zone = ns_stage(e, pcm.data(), pcm.size(), 1, 440);
    CHECK(zone >= 0 && ns_swap_bank(e, 0));
    CHECK(ns_send(e, {NS_GAIN, 0, 0, 0, 0, 0, 0, 0, 1}));
    CHECK(ns_send_demo(e, {NS_NOTE, 1, zone, 69, 0, 0, .4, 0, 100}, 0, .1));
    std::vector<float> out(48000);
    ns_render(e, out.data(), out.size() / 2);
    const auto peak = ns_read(e).peak;
    CHECK(std::abs(peak - .8f) < .001f);
    ns_destroy(e);
}
