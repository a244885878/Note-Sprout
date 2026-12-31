#include "audio.h"
#include "inspect.h"
#include "voice.h"
#include "phrasing.h"
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cmath>
#include <vector>

#define CHECK(x)                                                                                       \
    do {                                                                                               \
        if (!(x)) {                                                                                    \
            std::fprintf(stderr, "failed line %d: %s\n", __LINE__, #x);                                \
            std::exit(1);                                                                              \
        }                                                                                              \
    } while (0)

#include "capture_test.h"
#include "motion_test.h"
#include "quality_test.h"

// 立体声基频在前 80 ms 漂移，泛音稳定。只在默认主奏校正，并确保续奏从同一帧接入。
static void pianoHead() {
    constexpr int length = 4800;
    std::vector<int16_t> sample(length * 2);
    const auto prepare = [&](double drift, double harmonicDrift) {
        for (int i = 0; i < length; ++i) {
            const auto angle = 6.283185307179586 * 220 * i / 24000;
            const double offset = std::max(0., 1. - i / 1920.);
            for (int ch = 0; ch < 2; ++ch)
                sample[ch * length + i] =
                    std::lround(4500 * std::cos(angle + .23 * ch - offset * drift) +
                                3700 * std::cos(2 * angle - offset * harmonicDrift));
        }
    };
    for (int rate : {32000, 44100, 48000, 96000}) {
        const auto render = [&](bool demo, double from = 0., int profile = 0) {
            auto *e = ns_create(NS_AUDIO_ABI, rate);
            CHECK(ns_zone(e, sample.data(), length, 2, 0, 220) == 0);
            CHECK(ns_piano(e, 0, nullptr, 0));
            if (profile)
                CHECK(ns_send(e, {NS_PROFILE, 0, profile}));
            const ns_command note{NS_NOTE, 1, 0, 57, 0, 0, .2 - from, from, 70};
            if (demo)
                CHECK(ns_send_lead(e, note, .06, {0, 0, .11, 0}));
            else
                CHECK(ns_send_demo(e, note, 0, .06));
            std::vector<float> out(2 * int(std::round(rate * (.18 - from))));
            ns_render(e, out.data(), out.size() / 2);
            ns_destroy(e);
            return out;
        };
        prepare(2, 0);
        const auto plain = render(false), adjusted = render(true), resumed = render(true, .06);
        CHECK(plain != adjusted);
        CHECK(plain == render(true, 0, NS_TUNE));
        CHECK(std::equal(plain.begin(), plain.begin() + rate * 3 / 1000 * 2, adjusted.begin()));
        for (size_t i = rate * 2 / 100; i < resumed.size(); i++)
            CHECK(std::abs(adjusted[i + rate * 12 / 100] - resumed[i]) < 1e-5);
        prepare(0, 0);
        CHECK(render(false) == render(true));
        prepare(2, 2);
        CHECK(render(false) == render(true));
    }
    std::puts("PASS: piano lead head, overtone guard, profiles, seek and 4 rates");
}

// 一个声道开头有短促尖峰，后续的稳定段仍应能演奏强弱。两声道必须用同一增益。
static void dynamicRange() {
    constexpr int size = 9600;
    std::vector<int16_t> pcm(size * 2);
    for (int i = 0; i < size; ++i) {
        pcm[i] = i >= 119 && i <= 123 ? -16000 : int(2750 * std::sin(i * 6.283185307179586 / 100));
        pcm[i + size] = -2 * pcm[i];
    }
    for (const int rate : {32000, 44100, 48000, 96000}) {
        const auto render = [&](double target, double offset, int block) {
            auto *e = ns_create(NS_AUDIO_ABI, rate);
            CHECK(ns_zone(e, pcm.data(), size, 2, 0, 220) == 0);
            const ns_command key{NS_NOTE, 1, 0, 57, 0, 0, .3 - offset, offset, 65};
            CHECK(ns_send_lead(e, key, target, {0, 0, .045, 0}));
            std::vector<float> out(rate);
            for (int i = 0; i < rate / 2; i += block)
                ns_render(e, out.data() + 2 * i, std::min(block, rate / 2 - i));
            CHECK(ns_read(e).peak <= .46 && !ns_read(e).voices);
            ns_destroy(e);
            return out;
        };
        const auto soft = render(.055, 0, rate / 2);
        const auto loud = render(.18, 0, rate / 2);
        const auto resumed = render(.18, .1, 193);
        CHECK(render(.18, 0, 251) == loud);
        double a = 0, b = 0;
        for (int i = rate * 12 / 100; i < rate / 4; ++i) {
            CHECK(loud[2 * i + 1] == -2 * loud[2 * i]);
            CHECK(std::abs(loud[2 * i] - resumed[2 * (i - rate / 10)]) < 1e-5);
            a += soft[2 * i] * soft[2 * i];
            b += loud[2 * i] * loud[2 * i];
        }
        CHECK(a > 0 && b > 8 * a && b < 12 * a);
    }
    // 伴奏仅在交错右声道撞上第二个重音。只收窄此处额外恢复的余量。
    auto *e = ns_create(NS_AUDIO_ABI, 48000);
    pcm[4800 + size] = 19000;
    std::vector<int16_t> bed(22050);
    bed[2 * 4410 + 1] = 31000;
    CHECK(ns_zone(e, pcm.data(), size, 2, 0, 220) == 0);
    CHECK(ns_pcm(e, bed.data(), bed.size() / 2));
    CHECK(ns_send(e, {NS_BACKING, 0, 0, 0, 0, 0, .5}));
    CHECK(ns_send_lead(e, {NS_NOTE, 1, 0, 57, 0, 0, .3, 0, 65}, .18, {0, 0, .045, 0}));
    std::vector<float> mix(48000);
    ns_render(e, mix.data(), 24000);
    CHECK(mix[2 * 9600 + 1] > .88f && ns_read(e).peak < .92f);
    ns_destroy(e);
    std::puts("PASS: transient headroom, stereo, dynamics, seek and blocks at four rates");
}

static void demoBalance() {
    std::vector<float> block(4800 * 2);
    for (int amp : {2048, 8192}) {
        auto *e = ns_create(NS_AUDIO_ABI, 48000);
        std::vector<int16_t> sample(9600, amp);
        std::fill(sample.begin() + 4800, sample.end(), -amp);
        CHECK(ns_zone(e, sample.data(), 4800, 2, 0, 440) == 0);
        const ns_command n{NS_NOTE, 1, 0, 69, 0, 0, .05, 0, 60};
        CHECK(!ns_send_demo(e, n, 0, .19));
        CHECK(!ns_send_demo(e, n, .09, .1));
        CHECK(!ns_send_demo(e, {NS_NOTE, 1, 0, 69, 1, 0, .05, 0, 60}, 0, .1));
        CHECK(!ns_send_demo(e, {NS_BACKING}, 0, .1));
        CHECK(ns_send_demo(e, n, 0, .1));
        ns_render(e, block.data(), 4800);
        CHECK(std::abs(block[1000] - .065) < 1e-5);
        CHECK(std::abs(block[1001] + .065) < 1e-5);
        CHECK(ns_send(e, {NS_SILENCE}));
        CHECK(ns_send(e, n));
        ns_render(e, block.data(), 4800);
        CHECK(std::abs(block[1000] - .65 * .62 * std::pow(.6, 1.3) * amp / 32768.) < 1e-5);
        ns_destroy(e);
    }
    // 缓起后才渐强的采样。短音应比同力度长音的开头清楚，长音后段仍保留余量。
    auto swell = [](double duration) {
        auto *engine = ns_create(NS_AUDIO_ABI, 48000);
        std::vector<int16_t> sample(9600, 1024);
        std::fill(sample.begin() + 2400, sample.begin() + 4800, 4096);
        std::fill(sample.begin() + 4800, sample.end(), 30000);
        CHECK(ns_zone(engine, sample.data(), sample.size(), 1, 0, 440) == 0);
        CHECK(ns_send_demo(engine, {NS_NOTE, 1, 0, 69, 0, 0, duration, 0, 60}, 0, .15));
        std::vector<float> out(2 * 14400);
        ns_render(engine, out.data(), 14400);
        CHECK(ns_read(engine).peak <= .65 * .8 + 1e-5);
        ns_destroy(engine);
        return out[1000];
    };
    const auto sustained = swell(.35);
    CHECK(sustained > 0 && swell(.08) > sustained);
    auto *e = ns_create(NS_AUDIO_ABI, 48000);
    std::vector<int16_t> stereo(22050, 8192);
    CHECK(ns_pcm(e, stereo.data(), 11025));
    CHECK(!ns_send(e, {NS_BACKING, 0, 0, 0, 0, 0, .1, 0, 1.1}));
    CHECK(ns_send(e, {NS_BACKING, 0, 0, 0, 0, 0, .1, 0, .71}));
    ns_render(e, block.data(), 4800);
    CHECK(std::abs(block[1000] - .65 * .25 * .71) < 1e-5);
    CHECK(ns_send(e, {NS_BACKING, 0, 0, 0, 0, .1, .1}));
    ns_render(e, block.data(), 4800);
    CHECK(std::abs(block[1000] - .65 * .25) < 1e-5);
    ns_destroy(e);
}

static void boundaries() {
    std::vector<int16_t> voice(22050);
    int32_t fields[]{100, 440, 69, 70, 440, 860, 69, 72}, out[8]{};
    auto inspect = [&]() {
        return ns_inspect(NS_INSPECT_ABI, NS_BOUNDARY, voice.data(), voice.size(), fields, 2, out);
    };
    CHECK(inspect() && out[2] == 440 && out[7] == 440);
    for (int i = 0; i < 22050; ++i)
        voice[i] = std::lround(7000 * std::sin(6.283185307179586 * 440 * i / 22050));
    CHECK(inspect());
    CHECK(out[0] == 69 && out[1] == 70 && out[2] == 433 && out[3] == 100);
    CHECK(out[4] == 69 && out[5] == 72 && out[6] == 860 && out[7] == 440);
    CHECK(fields[1] == 440 && fields[4] == 440);
    CHECK(!ns_inspect(NS_INSPECT_ABI, NS_BOUNDARY, nullptr, voice.size(), fields, 2, out));
    CHECK(!ns_inspect(NS_INSPECT_ABI, -1, voice.data(), voice.size(), fields, 2, out));
    CHECK(!ns_inspect(0, NS_BOUNDARY, voice.data(), voice.size(), fields, 2, out));
    fields[4] = 439;
    CHECK(!inspect());
    std::puts("PASS: isolated boundaries, silence, repeat, immutable input, ABI and overlap");
}

static void pitch_review() {
    // 同一段稳定信号。原谱错半音和孤立错八度，另保留一处不确定的远跳。
    std::vector<int16_t> voice(22050 * 2);
    int32_t notes[]{0,  360, 68,   60,   360, 720, 69,   74,   720, 1080,
                    57, 88,  1080, 1440, 69,  70,  1440, 1800, 63,  66},
        out[20]{};
    const auto inspect = [&]() {
        return ns_inspect(NS_INSPECT_ABI, NS_PITCH, voice.data(), voice.size(), notes, 5, out);
    };
    CHECK(inspect());
    CHECK(out[0] == 68 && out[1] == 68 && !out[2] && !out[3]);
    for (int i = 0; i < 44100; ++i) {
        const auto phase = 6.283185307179586 * 440 * i / 22050;
        voice[i] = std::lround(7000 * std::sin(phase) + 1900 * std::sin(phase * 2) +
                               1000 * std::sin(phase * 3));
    }
    CHECK(inspect());
    for (int i = 0; i < 5; ++i) {
        CHECK(out[i * 4] == notes[i * 4 + 2]);
        CHECK(std::abs(out[i * 4 + 2] - 6900) <= 1 && out[i * 4 + 3] >= 975);
        CHECK(out[i * 4 + 1] == (i == 4 ? 63 : 69));
    }
    CHECK(notes[2] == 68 && notes[10] == 57);
    std::puts("PASS: independent pitch evidence, semitone, octave, uncertain jump and silence");
}

static void banks() {
    auto *e = ns_create(NS_AUDIO_ABI, 48000);
    std::vector<int16_t> up(24000, 8000), down(24000, -8000);
    std::vector<float> block(2 * 4800);
    const auto bytes = up.size() * sizeof(int16_t);
    CHECK(ns_stage(e, nullptr, 24000, 1, 440) < 0);
    CHECK(ns_stage(e, up.data(), 2399, 1, 440) < 0);
    const auto key = ns_stage(e, up.data(), 24000, 1, 440);
    CHECK(key >= 0 && ns_collect(e) == bytes);
    CHECK(!ns_send(e, {NS_NOTE, 1, key, 69, 1, 0, 1, 0, 100}));
    CHECK(ns_swap_bank(e, 0));
    CHECK(ns_send(e, {NS_NOTE, 1, key, 69, 0, 0.2, 0.1, 0, 100}));
    CHECK(ns_stage(e, down.data(), 24000, 1, 440) == key);
    CHECK(ns_swap_bank(e, 0));
    CHECK(ns_send(e, {NS_NOTE, 2, key, 69, 1, 0, 0.05, 0, 100}));
    ns_render(e, block.data(), 4800);
    CHECK(block[1000] < 0 && ns_collect(e) == 2 * bytes);
    CHECK(ns_stage(e, up.data(), 24000, 1, 440) == key);
    ns_discard(e);
    CHECK(ns_collect(e) == 2 * bytes);
    CHECK(ns_swap_bank(e, NS_TUNE));
    CHECK(!ns_send(e, {NS_NOTE, 3, key, 69, 1, 0, 1, 0, 100}));
    ns_render(e, block.data(), 4800);
    CHECK(ns_collect(e) == 2 * bytes);
    ns_render(e, block.data(), 4800);
    CHECK(block[1000] > 0);
    for (int i = 0; i < 4; ++i)
        ns_render(e, block.data(), 4800);
    CHECK(ns_collect(e) == 0 && ns_read(e).started == 2 && !ns_read(e).dropped);
    ns_destroy(e);
    std::puts("PASS: live bank swap, queued notes, abort, restore and reclamation");
}

static void keyUp() {
    auto *e = ns_create(NS_AUDIO_ABI, 48000);
    std::vector<int16_t> silent(2400), noise(6000, 16000);
    CHECK(ns_zone(e, silent.data(), 2400, 1, 1200, 440) == 0);
    CHECK(ns_piano(e, 0, nullptr, 0));
    CHECK(ns_zone(e, silent.data(), 2400, 1, 1200, 440) == 1);
    auto tick = [&](int n) {
        std::vector<float> block(n * 2);
        ns_render(e, block.data(), n);
        return block;
    };
    CHECK(!ns_swap_bank(e, NS_KEY_UP));
    const auto index = ns_stage(e, noise.data(), 6000, 1, 440);
    CHECK(index >= 0 && ns_swap_bank(e, NS_KEY_UP));
    CHECK(!ns_send(e, {NS_NOTE, 1, index, 69, 0, 0, 0.01, 0, 100}));
    CHECK(ns_send(e, {NS_NOTE, 1, 0, 69, 0, 0, 0.01, 0, 100}));
    tick(127);
    auto block = tick(12500);
    CHECK(block[2 * (480 - 127) - 2] == 0 && block[2 * (480 - 127)] > 0);
    CHECK(block[2 * (480 - 127 + 12000) - 2] > 0 && block[2 * (480 - 127 + 12000)] == 0);
    CHECK(ns_local_starts(e) == 1 && !ns_read(e).voices);
    CHECK(ns_send(e, {NS_NOTE, 2, 1, 69, 1, 0, 0.01, 0, 100}));
    CHECK(ns_send(e, {NS_NOTE, 3, 0, 72, 1, 0, 0.01, 0, 100}));
    tick(20000);
    CHECK(ns_local_starts(e) == 1);
    CHECK(ns_send(e, {NS_NOTE, 4, 0, 69, 1, 0, 1, 0, 100}));
    tick(180);
    CHECK(ns_send(e, {NS_PEDAL, 0, 0, 0, 1}));
    CHECK(ns_send(e, {NS_RELEASE, 4}));
    tick(6000);
    CHECK(ns_local_starts(e) == 1);
    CHECK(ns_send(e, {NS_PEDAL}));
    CHECK(tick(300)[0] > 0 && ns_local_starts(e) == 2);
    CHECK(ns_send(e, {NS_SILENCE}));
    tick(600);
    CHECK(!ns_read(e).voices);
    CHECK(ns_send(e, {NS_NOTE, 5, 0, 69, 1, 0, 1, 0, 100}));
    tick(200);
    CHECK(ns_send(e, {NS_SILENCE}));
    tick(600);
    CHECK(!ns_read(e).voices && ns_local_starts(e) == 2);
    CHECK(ns_send(e, {NS_NOTE, 6, 0, 69, 1, 0, 1, 0, 100}));
    tick(180);
    CHECK(ns_swap_bank(e, 0));
    CHECK(ns_send(e, {NS_RELEASE, 6}));
    tick(6000);
    CHECK(ns_collect(e) > 0 && ns_local_starts(e) == 3);
    tick(7000);
    tick(1);
    CHECK(ns_collect(e) == 0);
    ns_destroy(e);
    std::puts("PASS: independent key-up timing, pedal, cutoff, other instruments, bank lifetime");
}

static void phrasePedal() {
    for (unsigned rate : {32000, 44100, 48000, 96000}) {
        auto *e = ns_create(NS_AUDIO_ABI, rate);
        std::vector<int16_t> pcm(2400, 12000);
        CHECK(ns_zone(e, pcm.data(), pcm.size(), 1, 1200, 440) == 0);
        CHECK(ns_zone(e, pcm.data(), pcm.size(), 1, 1200, 440) == 1);
        CHECK(ns_piano(e, 0, nullptr, 0));
        const ns_command note{NS_NOTE, 1, 0, 69, 0, 0, .1, 0, 90};
        CHECK(!ns_send_with_tail(e, note, .10) && !ns_send_with_tail(e, note, 1.3));
        CHECK(!ns_send_with_tail(e, {NS_PEDAL}, .2));
        CHECK(!ns_send_with_tail(e, {NS_NOTE, 1, 1, 69, 0, 0, .1, 0, 90}, .2));
        CHECK(!ns_send_with_tail(e, {NS_NOTE, 1, 0, 69, 1, 0, .1, 0, 90}, .2));
        auto tick = [&](int n) {
            std::vector<float> out(2 * n);
            ns_render(e, out.data(), n);
        };
        CHECK(ns_send_with_tail(e, note, .36));
        CHECK(ns_send(e, {NS_NOTE, 2, 0, 69, 0, 0, .1, 0, 90}));
        tick(rate / 4);
        CHECK(ns_read(e).voices == 1);
        tick(static_cast<int>(rate * .21) - 12);
        CHECK(ns_read(e).voices == 1);
        tick(24);
        CHECK(!ns_read(e).voices);
        CHECK(ns_send_with_tail(e, note, .4));
        tick(rate / 50);
        const auto at = ns_read(e).frames / double(rate);
        CHECK(ns_send_with_tail(e, {NS_RETIME, 1, 0, 0, 0, at + .05}, .15));
        tick(rate / 5 + 12);
        CHECK(!ns_read(e).voices);
        CHECK(ns_send_with_tail(e, note, 1.2));
        tick(rate / 10);
        CHECK(ns_send(e, {NS_SILENCE}));
        tick(rate / 50);
        CHECK(!ns_read(e).voices);
        ns_destroy(e);
    }
    std::puts("PASS: phrase pedal per note, cancel, speed, profiles unchanged, 4 rates");
}
static void halfPedal() {
    auto *e = ns_create(NS_AUDIO_ABI, 48000);
    std::vector<int16_t> pcm(2400, 12000);
    CHECK(ns_zone(e, pcm.data(), pcm.size(), 1, 1200, 440) == 0);
    CHECK(ns_piano(e, 0, nullptr, 0));
    auto block = [&](int frames) {
        std::vector<float> out(frames * 2);
        ns_render(e, out.data(), frames);
        return out;
    };
    auto duration = [&](int profile, bool hand) {
        CHECK(ns_send(e, {NS_PROFILE, 0, profile}));
        CHECK(ns_send(e, {NS_NOTE, 1, 0, 69, hand, 0, hand ? 10. : 0.05, 0, 90}));
        block(2400);
        if (hand) {
            CHECK(ns_send(e, {NS_PEDAL, 0, 0, 0, 1}));
            CHECK(ns_send(e, {NS_RELEASE, 1}));
        }
        auto samples = block(72000);
        int i = 0;
        while (i < 72000 && samples[i * 2] > 0)
            ++i;
        CHECK(ns_send(e, {NS_PEDAL}));
        block(6400);
        CHECK(ns_read(e).voices == 0);
        return i;
    };
    CHECK(!ns_send(e, {NS_PEDAL, 0, 0, 0, 1, 0, 0, 0, 1.1}));
    CHECK(duration(0, true) == 72000);
    CHECK(std::abs(duration(0, false) - 5280) < 3);
    for (auto preset : {NS_SHALLOW, NS_HALF, NS_DEEP}) {
        const auto n = duration(preset, true);
        CHECK(duration(preset, false) == n);
        const double d = static_cast<double>(preset) / 32;
        CHECK(std::abs(n - 48000 * (.11 + .38 * d / (1 - d))) < 6);
        std::printf("damper %.0f%%: %d frames\n", d * 100, n);
    }
    CHECK(ns_send(e, {NS_NOTE, 2, 0, 69, 1, 0, 10, 0, 90}));
    block(2400);
    CHECK(ns_send(e, {NS_PEDAL, 0, 0, 0, 1, 0, 0, 0, 0.5}));
    CHECK(ns_send(e, {NS_RELEASE, 2}));
    const auto first = block(13000);
    CHECK(first[0] > first.back() && first.back() > 0);
    CHECK(ns_send(e, {NS_PEDAL, 0, 0, 0, 1, 0, 0, 0, 1}));
    const auto held = block(48000);
    CHECK(held[0] <= first.back() && held[0] == held.back() && held[0] > 0);
    CHECK(ns_send(e, {NS_PEDAL, 0, 0, 0, 1, 0, 0, 0, .25}));
    CHECK(block(128).back() < held.back());
    CHECK(ns_send(e, {NS_SILENCE}));
    block(480);
    CHECK(!ns_read(e).voices && !ns_read(e).dropped);
    CHECK(ns_send(e, {NS_PEDAL, 0, 0, 0, 1}));
    CHECK(ns_send(e, {NS_NOTE, 3, 0, 69, 1, 0, 10, 0, 90}));
    CHECK(ns_send(e, {NS_RELEASE, 3}));
    CHECK(ns_send(e, {NS_PEDAL}));
    CHECK(block(128)[0] > 0);
    block(6000);
    CHECK(!ns_read(e).voices);
    ns_destroy(e);
    std::puts("PASS: half pedal, continuous damper, catch without retrigger, fast silence");
}

static void resonance() {
    std::vector<int16_t> wave(4800);
    for (int i = 0; i < 4800; ++i)
        wave[i] = static_cast<int16_t>(16000 * std::sin(6.283185307179586 * 440 * i / 24000));
    for (unsigned rate : {8000, 44100, 48000, 192000}) {
        auto engine = [&](int profile) {
            auto *e = ns_create(NS_AUDIO_ABI, rate);
            for (int zone = 0; zone < 2; ++zone)
                CHECK(ns_zone(e, wave.data(), 4800, 1, 2400, 440) == zone);
            CHECK(ns_piano(e, 0, nullptr, 0));
            CHECK(ns_send(e, {NS_PROFILE, 0, profile}));
            return e;
        };
        auto render = [&](int profile, int zone, unsigned size, bool pedal = false) {
            auto *e = engine(profile);
            if (pedal)
                CHECK(ns_send(e, {NS_PEDAL, 0, 0, 0, 1}));
            if (zone == 1) {
                CHECK(ns_pcm(e, wave.data(), 2400));
                CHECK(ns_send(e, {NS_BACKING, 0, 0, 0, 0, .32, .09}));
            }
            CHECK(ns_send(e, {NS_NOTE, 1, zone, 69, 0, 0, .15, 0, 75}));
            std::vector<float> out(5 * rate);
            for (unsigned i = 0; i < out.size() / 2; i += size)
                ns_render(e, out.data() + i * 2, std::min(size, 5 * rate / 2 - i));
            CHECK(ns_read(e).started == 1 && !ns_read(e).voices && !ns_read(e).dropped);
            ns_destroy(e);
            return out;
        };
        auto peak = [&](const std::vector<float> &out, double first, double until) {
            float result = 0;
            for (unsigned i = first * rate * 2; i < until * rate * 2; ++i) {
                CHECK(std::isfinite(out[i]) && std::abs(out[i]) <= 1);
                result = std::max(result, std::abs(out[i]));
            }
            return result;
        };
        const auto dry = render(0, 0, 256);
        const auto wet = render(NS_STRINGS, 0, 173);
        CHECK(wet == render(NS_STRINGS, 0, rate));
        CHECK(render(NS_STRINGS, 1, 223) == render(0, 1, 256));
        CHECK(!peak(dry, .27, 2.5));
        CHECK(peak(wet, .27, .4) > 1e-4 && peak(wet, .27, .4) < .025);
        CHECK(peak(wet, .5, .7) < peak(render(NS_STRINGS, 0, 256, true), .5, .7));
        CHECK(!peak(wet, 2.27, 2.5));
        // 独立共鸣仍在发声、88 键同时发声时都要能紧急收音。
        auto *e = engine(NS_STRINGS);
        std::vector<float> block(rate);
        for (int n : {1, 88}) {
            for (int i = 0; i < n; ++i)
                CHECK(ns_send(e, {NS_NOTE, unsigned(i + 1), 0, n == 1 ? 69 : 21 + i, 0, 0,
                                  n == 1 ? .15 : 4., 0, 90}));
            ns_render(e, block.data(), rate * 3 / 10);
            CHECK(ns_read(e).voices == (n == 1 ? 0 : 88));
            CHECK(peak(block, 0, .3) > .01);
            CHECK(ns_send(e, {NS_SILENCE}));
            ns_render(e, block.data(), rate / 2);
            CHECK(peak(block, 0, .005) > 0 && !peak(block, .007, .5));
        }
        CHECK(!ns_read(e).dropped);
        ns_destroy(e);
    }
    std::puts("PASS: coupled strings, pedal, isolation, silence, block sizes and rates");
}

static void articulationCheck() {
    const int32_t tune[] = {0,  230, 60,   72,   230, 360, 60,   72,   368, 598,  62,
                            70, 609, 950,  65,   65,  950, 1410, 66,   60,  1610, 1960,
                            70, 73,  2300, 2330, 69,  70,  2330, 2700, 69,  62};
    int32_t p[32]{};
    CHECK(ns_phrasing(NS_PHRASE_ABI, 500000, tune, 8, p));
    CHECK(p[3] == -23 && p[7] == 3 && p[11] == 22 && p[15] == -16);
    CHECK(p[19] == 0 && p[23] == 0 && p[27] == 0 && p[31] == 0);
    for (int i = 0; i < 8; i++) {
        CHECK(tune[i * 4 + 1] - tune[i * 4] + p[i * 4 + 3] >= 30);
        if (i < 7)
            CHECK(tune[i * 4 + 1] + p[i * 4 + 3] <= tune[i * 4 + 4] + 18);
    }
    int last = 0;
    for (int until = 140; until <= 380; until++) {
        const int32_t pair[] = {0, until, 60, 80, until, until + 100, 64, 76};
        CHECK(ns_phrasing(1, 500000, pair, 2, p));
        CHECK(until == 140 || std::abs(p[3] - last) <= 1);
        last = p[3];
    }
    std::puts("PASS: repeat, quick steps, legato, semitone, breath and minimum length");
}
static void phrasing() {
    std::vector<int32_t> row{0,  250, 60,   70,   250, 430, 62,   64,   500, 1180,
                             64, 82,  1200, 1450, 62,  70,  1900, 2300, 61,  70};
    auto original = row;
    std::vector<int32_t> result(row.size(), -1);
    auto run = [&]() { return ns_phrasing(NS_PHRASE_ABI, 500000, row.data(), 5, result.data()); };
    CHECK(run() && row == original);
    CHECK(result[5] == NS_PASSING && result[6] < 0);
    CHECK(result[9] == NS_ACCENT && result[10] > 0);
    CHECK(result[12] == 0 && result[16] == 1 && result[18] == 0);
    CHECK(!ns_phrasing(-1, 500000, row.data(), 5, result.data()));
    CHECK(!ns_phrasing(1, 500000, row.data(), 8001, result.data()));
    CHECK(!ns_phrasing(1, 500000, row.data(), 5, row.data()));
    row[4] = 1;
    CHECK(!run());
    row = original;
    row[4] = INT32_MAX;
    CHECK(!run());
    row = original;
    row[1] = INT32_MIN;
    CHECK(!run());
    row = original;
    row[2] = 109;
    CHECK(!run());
    row = original;
    row[3] = 128;
    CHECK(!run());
    row = original;
    row.resize(32000);
    for (int i = 0; i < 8000; i++) {
        row[4 * i] = i * 45;
        row[4 * i + 1] = i * 45 + 42;
        row[4 * i + 2] = 60;
        row[4 * i + 3] = 74;
    }
    result.resize(row.size());
    CHECK(ns_phrasing(1, 500000, row.data(), 8000, result.data()));
    CHECK(result[31996] > 55);
    for (int i = 0; i < 8000; i++) {
        CHECK(result[4 * i + 2] >= -145 && result[4 * i + 2] <= 135);
        CHECK(!i || result[4 * i] >= result[4 * i - 4]);
    }
    std::puts("PASS: bounded phrase shaping, dynamics, 8000 events");
}

// 从拨弦前段、跨循环和长尾中间恢复，同一琴箱在不同音频块大小下也要连续。
static void guitarResume() {
    constexpr int size = 9600;
    std::vector<int16_t> wave(size);
    for (int i = 0; i < size; ++i) {
        const auto angle = 6.283185307179586 * 100 * i / 24000;
        wave[i] = static_cast<int16_t>(12000 * std::sin(angle) + 5700 * std::cos(8 * angle));
    }
    for (int rate : {8000, 44100, 48000, 96000, 192000}) {
        const auto play = [&](int offset, int block) {
            auto *e = ns_create(NS_AUDIO_ABI, rate);
            CHECK(ns_zone(e, wave.data(), size, 1, 4800, 100) == 0);
            CHECK(ns_pluck(e, 0, NS_GUITAR));
            const double cut = double(offset) / rate;
            const ns_command c{NS_NOTE, 1, 0, 44, 0, 0, 1.4 - cut, cut, 84};
            CHECK(ns_send_touch(e, c, .14, {.64, .02, .08, 5}, .75));
            const int frames = rate * 3 / 2 - offset;
            std::vector<float> out(2 * frames);
            for (int i = 0; i < frames; i += block)
                ns_render(e, out.data() + 2 * i, std::min(block, frames - i));
            CHECK(ns_read(e).started == 1 && !ns_read(e).voices && !ns_read(e).dropped);
            ns_destroy(e);
            return out;
        };
        const auto full = play(0, 1031);
        for (const int cut : {rate / 25, rate / 3, rate * 13 / 10}) {
            const auto resumed = play(cut, 79);
            double error = 0;
            for (int i = rate / 250; i < static_cast<int>(resumed.size()); ++i)
                error = std::max(error, std::abs(double(resumed[i]) - full[2 * cut + i]));
            CHECK(error < .000025);
        }
    }
    std::puts("PASS: guitar body on seek, warm attack, loop, long tail and five sample rates");
}

static void plucked() {
    constexpr int testRate = 24000;
    std::vector<int16_t> wave(testRate / 5);
    for (int i = 0; i < testRate / 5; ++i)
        wave[i] = static_cast<int16_t>(14000 * std::sin(6.283185307179586 * 440 * i / testRate));
    for (unsigned rate : {8000u, 44100u, 48000u, 96000u, 192000u}) {
        auto *e = ns_create(NS_AUDIO_ABI, rate);
        CHECK(e);
        for (int i = 0; i < 3; ++i)
            CHECK(ns_zone(e, wave.data(), wave.size(), 1, testRate / 10, 440) == i);
        CHECK(!ns_pluck(e, -1, NS_GUITAR) && !ns_pluck(e, 0, 3));
        CHECK(ns_pluck(e, 0, NS_GUITAR) && ns_pluck(e, 1, NS_MUSIC_BOX));
        CHECK(!ns_pluck(e, 0, NS_MUSIC_BOX) && !ns_piano(e, 0, nullptr, 0));
        CHECK(ns_piano(e, 2, nullptr, 0) && !ns_pluck(e, 2, NS_MUSIC_BOX));
        std::vector<float> out(rate / 5 * 2);
        const auto tenth = [&]() {
            ns_render(e, out.data(), rate / 10);
            double energy = 0;
            for (unsigned i = 0; i < rate / 10; ++i) {
                const auto x = out[i * 2];
                CHECK(std::isfinite(x) && std::abs(x) < 1 && x == out[i * 2 + 1]);
                energy += x * x;
            }
            return energy / rate * 10;
        };
        // 快速轻点也应保留簧片余音，后续踩踏及变速不延长金属声。
        CHECK(ns_send(e, {NS_NOTE, 1, 1, 69, 1, 0, .015, 0, 90}));
        CHECK(ns_send(e, {NS_RELEASE, 1}));
        const auto attack = tenth();
        CHECK(attack > .002 && ns_read(e).voices == 1);
        CHECK(!ns_pluck(e, 0, NS_GUITAR));
        CHECK(ns_send(e, {NS_RETIME, 1, 0, 0, 0, 90}));
        CHECK(ns_send(e, {NS_PEDAL, 0, 0, 0, 1}));
        double late = 0;
        for (int i = 0; i < 10; ++i)
            late = tenth();
        CHECK(late > 0 && late < attack * .05);
        for (int i = 0; i < 15; ++i)
            tenth();
        CHECK(!ns_read(e).voices);
        // 木吉他的切音不会被钢琴延音踏板拦住。
        CHECK(ns_send(e, {NS_NOTE, 2, 0, 69, 1, 0, 45, 0, 90}));
        const auto guitar = tenth();
        for (int i = 0; i < 15; ++i)
            late = tenth();
        CHECK(late > 0 && late < guitar * .1);
        CHECK(ns_send(e, {NS_RELEASE, 2}));
        tenth();
        tenth();
        CHECK(!ns_read(e).voices);
        // 取消未来的簧片、快速重拨及切音都不留旧声部。
        const auto future = ns_read(e).frames / double(rate) + .05;
        CHECK(ns_send(e, {NS_NOTE, 3, 1, 69, 0, future, 2, 0, 95}));
        CHECK(ns_send(e, {NS_RELEASE, 3}));
        CHECK(ns_send(e, {NS_NOTE, 4, 1, 69, 1, future, 2, 0, 95}));
        CHECK(ns_send(e, {NS_RELEASE, 4}));
        CHECK(tenth() == 0);
        CHECK(ns_send(e, {NS_NOTE, 5, 0, 69, 0, 0, 1, 5.85, 95}));
        CHECK(ns_send(e, {NS_RETIME, 5, 0, 0, 0, 99}));
        CHECK(tenth() > 0);
        for (int i = 0; i < 3; ++i)
            tenth();
        CHECK(!ns_read(e).voices);
        for (int i = 0; i < 88; ++i)
            CHECK(
                ns_send(e, {NS_NOTE, static_cast<uint32_t>(10 + i), i % 2, i + 21, 1, 0, 3, .06, 40}));
        CHECK(tenth() > 0);
        CHECK(ns_read(e).voices == 88 && ns_read(e).dropped == 0);
        CHECK(ns_send(e, {NS_SILENCE}));
        tenth();
        CHECK(tenth() == 0 && !ns_read(e).voices);
        ns_destroy(e);
    }
    std::puts("PASS: music box strike, guitar response, bounded decay and panic, 88 voices x5 rates");
}

// 固定频率的校验信号，依次测试开头空白、高峰均比、慢起弓及短促强起。
static void leadAttacks() {
    constexpr int frames = 12000;
    std::vector<int16_t> wave(frames);
    for (int kind : {0, 1, 2, 3}) {
        for (int i = 0; i < frames; ++i) {
            const double angle = 6.283185307179586 * 200 * i / 24000;
            double env = std::clamp((i - 720.) / 1480., 0., 1.);
            if (kind == 1)
                env = i % 24 == 0 ? 6.2 : 1.;
            if (kind == 2)
                env = .15 + .85 * std::clamp(i / 3500., 0., 1.);
            if (kind == 3)
                env = 1.45 - .68 * std::clamp((i - 1500.) / 1700., 0., 1.);
            wave[i] = std::lround(4000 * env * std::cos(angle));
        }
        for (int rate : {32000, 44100, 48000, 96000}) {
            auto *e = ns_create(NS_AUDIO_ABI, rate);
            CHECK(ns_zone(e, wave.data(), frames, 1, 0, 220) == 0);
            const auto play = [&](double target, double entry, uint32_t id) {
                CHECK(ns_send_line(e, {NS_NOTE, id, 0, 57, 0, (id - 1) * .5, .3, 0, 65}, target,
                                   {entry, .005, 0, .04, 0}));
                std::vector<float> out(rate);
                ns_render(e, out.data(), rate / 2);
                double power = 0;
                int start = rate;
                for (int i = 0; i < rate / 2; ++i) {
                    const auto x = out[i * 2];
                    CHECK(std::abs(x) < .91);
                    if (i >= rate / 100 && i < rate * 13 / 100)
                        power += x * x;
                    if (std::abs(x) > .005)
                        start = std::min(i, start);
                }
                if (!kind)
                    CHECK(start < rate * .019);
                return power;
            };
            if (kind != 1) {
                const double onset = play(.08, 0, 1), linked = play(.08, .12, 2);
                CHECK(onset > linked * .79 && onset < linked * 1.26);
            } else {
                const double light = play(.11, 0, 1), heavy = play(.15, 0, 2);
                CHECK(heavy > light * 1.26);
            }
            ns_destroy(e);
        }
    }
    std::puts("PASS: sustained lead attack alignment, accent and peak headroom");
}

// 同一低音采样，最高泛音占优时也不能把声部滤掉。另测短采样和早循环的回退。
static void touchLevel() {
    for (int frames : {2400, 3360, 9600}) {
        const int loop = frames == 9600 ? 1200 : 0;
        std::vector<int16_t> wave(frames * 2);
        for (int ch = 0; ch < 2; ++ch)
            for (int i = 0; i < frames; ++i) {
                const double angle = 6.283185307179586 * 220 * i / 24000;
                wave[frames * ch + i] = std::lround(
                    (1 - .5 * ch) * (1800 * std::sin(angle) + 13000 * std::sin(36 * angle)));
            }
        const auto render = [&](double warmth) {
            auto *e = ns_create(NS_AUDIO_ABI, 48000);
            CHECK(ns_zone(e, wave.data(), frames, 2, loop, 220) == 0);
            const ns_command key{NS_NOTE, 1, 0, 57, 0, 0, .17, 0, 70};
            const ns_contour shape{0, 0, .04, 0};
            CHECK(!ns_send_touch(e, key, .08, shape, NAN));
            CHECK(!ns_send_touch(e, key, .08, shape, -.1));
            CHECK(!ns_send_touch(e, key, .08, shape, 1.01));
            CHECK(ns_send_touch(e, key, .08, shape, warmth));
            std::vector<float> out(2 * 4800);
            ns_render(e, out.data(), 4800);
            ns_destroy(e);
            return out;
        };
        const auto dry = render(0), wet = render(1);
        if (frames < 3360 || loop)
            CHECK(dry == wet);
        else
            CHECK(dry != wet);
        for (int ch = 0; ch < 2; ++ch) {
            double before = 0, after = 0;
            for (size_t i = ch; i < dry.size(); i += 2) {
                before += dry[i] * dry[i];
                after += wet[i] * wet[i];
            }
            CHECK(before > 0 && after > before * .87 && after < before * 1.05);
        }
    }
    std::puts("PASS: high partial touch level, stereo, short samples and early loops");
}

// 单次敲击后同相衰减的校验信号。复合音、失谐和短采样仍在原录音末尾结束。
static void oneShot() {
    for (int kind : {0, 1, 2, 3}) {
        const int size = kind == 3 ? 8000 : 24000;
        std::vector<int16_t> wave(size);
        for (int i = 0; i < size; ++i) {
            const auto t = i / 24000.;
            const auto phase = 6.283185307179586 * t;
            double x = std::cos((kind == 2 ? 240 : 220) * phase);
            if (kind == 1)
                x += std::cos(405 * phase);
            wave[i] = std::lround(8000 * x * std::exp(-4.5 * t));
        }
        for (int rate : {32000, 44100, 48000, 96000}) {
            auto *e = ns_create(NS_AUDIO_ABI, rate);
            CHECK(ns_zone(e, wave.data(), size, 1, 0, 220) == 0);
            const double points[] = {0, 0, .1, 0};
            CHECK(ns_tuning(e, 0, points, 2));
            const ns_contour contour{0, 0, .04, 0};
            CHECK(ns_send_lead(e, {NS_NOTE, 1, 0, 57, 0, 0, 1.8, 0, 65}, .1, contour));
            std::vector<float> out(rate * 4);
            ns_render(e, out.data(), rate * 2);
            if (!kind) {
                CHECK(std::abs(motionCents(out, rate, 1.1, 1.7)) < .1);
                CHECK(ns_send_lead(e, {NS_NOTE, 2, 0, 57, 0, 2, .6, 1.2, 65}, .1, contour));
                std::vector<float> resumed(rate * 2);
                ns_render(e, resumed.data(), rate);
                for (int k = rate / 100; k < rate; ++k)
                    CHECK(std::abs(resumed[k] - out[k + rate * 12 / 5]) < .00001);
            } else {
                // 24 kHz 转 44.1 kHz 的分数帧累加可能恰好停在末帧，下一帧起必须静音。
                const int after = static_cast<int>(std::ceil(double(size) * rate / 24000)) + 1;
                for (int k = 2 * after; k < 4 * rate; ++k)
                    CHECK(out[k] == 0);
            }
            CHECK(!ns_read(e).voices && !ns_read(e).dropped);
            ns_destroy(e);
        }
    }
    std::puts("PASS: one-shot resonance, pitch, offset and fallback at 4 rates");
}

static void vocalTrack() {
    constexpr int rate = 22050;
    CHECK(notesprout::contourFrames(360 * rate) == 72000);
    for (int size : {1, 661, rate - 1, rate, 10 * rate, 10 * rate + 1, 11 * rate + 97}) {
        std::vector<int16_t> pcm(size);
        for (int i = 0; i < size; i++)
            pcm[i] = std::lround(7000 * std::sin(6.283185307179586 * 440 * i / rate));
        const int count = notesprout::contourFrames(size);
        std::vector<int32_t> out(count + 1, -1);
        notesprout::voiceContour(pcm.data(), size, out.data());
        CHECK(out.back() == -1);
        for (int i = 0; i < count; ++i) {
            CHECK(out[i] >= 0);
            if (i >= 15 && i + 15 < count)
                CHECK(std::abs(out[i] - 6900) <= 4);
        }
    }
    std::puts("PASS: continuous voice pitch, partial frames and ten-second seams");
}

int main() {
    quality();
    spectralEdges();
    leadHeadroom();
    seamPeak();
    localPeak();
    vocalTrack();
    captureTest();
    plucked();
    guitarResume();
    phrasing();
    articulationCheck();
    pianoHead();
    leadAttacks();
    oneShot();
    touchLevel();
    motionTest();
    recordedMotionTest();
    splitPartialTest();
    dampingTest();
    breathTest();
    dynamicRange();
    demoBalance();
    boundaries();
    pitch_review();
    resonance();
    halfPedal();
    phrasePedal();
    keyUp();
    banks();
    CHECK(!ns_create(0, 48000));
    auto *e = ns_create(NS_AUDIO_ABI, 48000);
    CHECK(e);
    std::vector<int16_t> wave(2400, 16384);
    CHECK(ns_zone(e, wave.data(), 2400, 1, 1200, 440) == 0);
    CHECK(ns_zone(e, wave.data(), 2400, 1, 2400, 440) == -1);
    auto tick = [&](int frames) {
        std::vector<float> out(frames * 2);
        ns_render(e, out.data(), frames);
        for (auto x : out)
            CHECK(std::isfinite(x) && std::abs(x) < 1);
        return out;
    };
    auto note = [&](unsigned id, double at = 0, double length = 60, int midi = 69) {
        CHECK(ns_send(e, {NS_NOTE, id, 0, midi, at == 0, at, length, 0, 80}));
    };
    CHECK(!ns_send(e, {NS_NOTE, 0, 0, 60, 0, 0, 1, 0, 80}));
    CHECK(!ns_send(e, {NS_GAIN, 0, 0, 0, 0, 0, 0, 0, NAN}));
    // 分拍变速样例，与协议中正常播放、半速及等待两秒的时间点一一对照。
    for (auto timing : {std::vector<double>{0, .5, 1, 2}, {0, 1, 2, 4}, {0, .5, 3, 4}}) {
        const double base = ns_read(e).frames / 48000.;
        for (int i = 0; i < 4; ++i)
            note(i + 1, base + timing[i], .1, std::vector<int>{60, 64, 63, 67}[i]);
        const auto out = tick(5 * 48000);
        for (const auto s : timing) {
            const int frame = std::lround(s * 48000);
            CHECK(out[2 * frame] > 0);
            if (frame)
                CHECK(out[2 * frame - 2] == 0);
        }
        CHECK(ns_read(e).voices == 0);
    }
    for (int midi = 21; midi <= 108; ++midi)
        note(midi, 0, 60, midi);
    tick(256);
    CHECK(ns_read(e).voices == 88 && ns_read(e).dropped == 0);
    CHECK(ns_send(e, {NS_SILENCE}));
    tick(600);
    CHECK(ns_read(e).voices == 0);
    note(1);
    note(2);
    tick(256);
    CHECK(ns_send(e, {NS_PEDAL, 0, 0, 0, 1}));
    CHECK(ns_send(e, {NS_RELEASE, 1}));
    tick(10000);
    CHECK(ns_read(e).voices == 2);
    CHECK(ns_send(e, {NS_PEDAL}));
    tick(10000);
    CHECK(ns_read(e).voices == 1);
    CHECK(ns_send(e, {NS_RELEASE, 2}));
    tick(10000);
    CHECK(ns_read(e).voices == 0);
    const double at = ns_read(e).frames / 48000. + 0.5;
    note(66, at);
    CHECK(ns_send(e, {NS_RELEASE, 66}));
    CHECK(ns_pcm(e, wave.data(), 1200));
    CHECK(ns_send(e, {NS_BACKING, 0, 0, 0, 0, at, .02}));
    auto out = tick(48000);
    CHECK(out[47998] == 0 && out[48000] > 0 && out[48001] > 0 && out[49920] == 0);
    CHECK(ns_read(e).backing_frames == 960 && !ns_read(e).voices);
    CHECK(ns_pcm(e, nullptr, 0));
    tick(128);
    // 累计六分钟，检查非整数周期回调间的起音误差和时钟漂移。
    const auto before = ns_read(e);
    for (int second = 0; second < 360; ++second) {
        note(second + 1, before.frames / 48000. + second + .25, .08);
        auto block = tick(48000);
        CHECK(block[23998] == 0 && block[24000] > 0);
    }
    CHECK(ns_read(e).frames == before.frames + 360 * 48000);
    CHECK(ns_read(e).started == before.started + 360 && ns_read(e).dropped == 0);
    for (unsigned i = 0; i < 2200; ++i)
        ns_send(e, {NS_PEDAL});
    tick(128);
    CHECK(ns_read(e).dropped > 0 && ns_read(e).voices == 0);
    ns_destroy(e);
    std::puts("PASS: ABI, timing x3, 88 voices, pedal, cancel, stereo PCM, 360s, overflow");
}
