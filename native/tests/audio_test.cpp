#include "audio.h"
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

int main() {
    halfPedal();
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
