#pragma once
#include "capture.h"

// 用四个相同引擎核对录音时的监听、主奏和伴奏。单独渲染每轨与从合奏中
// 同时取得的分轨必须一致，包括踏板尾音、琴弦共鸣和单声道鼓点。
static void captureTest() {
    constexpr unsigned rate = 48000;
    std::vector<int16_t> tone(2400), backing(2 * 22050);
    for (unsigned i = 0; i < tone.size(); ++i)
        tone[i] = std::lround(3200 * std::sin(6.283185307179586 * 440 * i / 24000));
    for (unsigned i = 0; i < backing.size() / 2; ++i) {
        backing[2 * i] = 1500;
        backing[2 * i + 1] = -1400;
    }
    auto *tap = ns_create(1, rate), *mix = ns_create(1, rate), *lead = ns_create(1, rate),
         *band = ns_create(1, rate);
    const unsigned step = 7907;
    std::vector<float> output(step * 2), reference(step * 2), first(step * 2), second(step * 2),
        pcm(step * 4);
    std::vector<double> events(128 * NS_TAKE_FIELDS);
    for (auto e : {tap, mix, lead, band}) {
        CHECK(ns_zone(e, tone.data(), tone.size(), 1, 1200, 440) == 0);
        CHECK(ns_zone(e, tone.data(), tone.size(), 1, 1200, 440) == 1);
        CHECK(ns_piano(e, 0, nullptr, 0));
        CHECK(ns_send(e, {NS_PROFILE, 0, NS_STRINGS}));
        CHECK(ns_send(e, {NS_GAIN, 0, 0, 0, 0, 0, 0, 0, .65}));
        CHECK(ns_pcm(e, backing.data(), 22050));
        ns_render(e, output.data(), 205);
    }
    CHECK(!ns_capture_begin(nullptr) && !ns_capture_end(tap) && !ns_capture_clear(tap));
    CHECK(ns_capture_pending(tap).state == NS_TAKE_IDLE);
    CHECK(ns_capture_begin(tap) && !ns_capture_begin(tap));
    CHECK(ns_capture_pending(tap).state == NS_TAKE_ARMED);
    CHECK(!ns_send_band(tap, {NS_NOTE, 6, 0, 53, 0, 0, .1, 0, 90}));
    CHECK(!ns_send_band(tap, {NS_NOTE, 6, 1, 53, 1, 0, .1, 0, 90}));
    CHECK(!ns_send_band(tap, {NS_RELEASE, 1}));
    for (auto e : {tap, mix, lead}) {
        CHECK(ns_send(e, {NS_NOTE, 1, 0, 69, 1, 0, 1, 0, 85}));
        CHECK(ns_send(e, {NS_PEDAL, 0, 0, 0, 1}));
    }
    for (auto e : {tap, mix, band}) {
        CHECK(ns_send_band(e, {NS_NOTE, 2, 1, 64, 0, .021, .6, 0, 65}));
        CHECK(ns_send(e, {NS_BACKING, 0, 0, 0, 0, .12, .5, 0}));
    }
    auto near = [](float x, float y) { return std::abs(x - y) < .000001f; };
    for (unsigned pass = 0; pass < 95; ++pass) {
        if (pass == 1)
            for (auto e : {tap, mix, lead})
                CHECK(ns_send(e, {NS_RELEASE, 1}));
        if (pass == 3)
            for (auto e : {tap, mix, lead})
                CHECK(ns_send(e, {NS_PEDAL}));
        if (pass == 70)
            for (auto e : {tap, mix, lead})
                CHECK(ns_send(e, {NS_NOTE, 3, 0, 65, 1, 0, .18, 0, 80}));
        ns_render(tap, output.data(), step);
        ns_render(mix, reference.data(), step);
        ns_render(lead, first.data(), step);
        ns_render(band, second.data(), step);
        CHECK(output == reference);
        const auto block = ns_capture_pending(tap);
        CHECK(block.state == NS_TAKE_RUNNING && block.origin == 205 && block.frames == step);
        CHECK(block.events == (pass == 0 ? 4u : pass == 1 || pass == 3 || pass == 70 ? 1u : 0u));
        CHECK(!ns_capture_pull(tap, nullptr, 1, nullptr, 0));
        CHECK(!ns_capture_pull(tap, pcm.data(), step + 1, events.data(), 0));
        CHECK(!ns_capture_pull(tap, pcm.data(), step, events.data(), block.events + 1));
        CHECK(ns_capture_pull(tap, pcm.data(), 1, events.data(), block.events));
        CHECK(ns_capture_pull(tap, pcm.data() + 4, step - 1, nullptr, 0));
        CHECK(ns_capture_pending(tap).frames == 0 && !ns_capture_clear(tap));
        if (pass == 0) {
            CHECK(events[1] == NS_NOTE && events[5] == 1 && events[9] == 85 && events[10] == 0);
            CHECK(events[NS_TAKE_FIELDS + 1] == NS_PEDAL);
            CHECK(events[NS_TAKE_FIELDS * 2 + 10] == 1 && events[NS_TAKE_FIELDS * 3 + 1] == NS_BACKING);
        }
        if (block.events)
            CHECK(events[0] == step * pass);
        if (pass == 1)
            CHECK(events[1] == NS_RELEASE && events[2] == 1);
        for (unsigned i = 0; i < step; ++i) {
            for (unsigned ch = 0; ch < 2; ++ch) {
                CHECK(near(.65f * pcm[4 * i + ch], first[2 * i + ch]));
                CHECK(near(.65f * pcm[4 * i + 2 + ch], second[2 * i + ch]));
            }
        }
    }
    CHECK(ns_capture_end(tap) && !ns_capture_end(tap));
    ns_render(tap, output.data(), 350);
    CHECK(ns_capture_pending(tap).state == NS_TAKE_DONE && ns_capture_clear(tap));
    // 堵塞时保留首批完整音频，不能以较新的内容覆盖录音开头。
    CHECK(ns_capture_begin(tap));
    CHECK(ns_send(tap, {NS_NOTE, 8, 0, 65, 1, 0, .18, 0, 80}));
    for (int i = 0; i < 34; ++i)
        ns_render(tap, output.data(), step);
    const auto full = ns_capture_pending(tap);
    CHECK(full.state == NS_TAKE_FULL && full.frames == 33 * step && full.events == 1);
    CHECK(!ns_capture_end(tap) && !ns_capture_clear(tap));
    for (int i = 0; i < 33; ++i) {
        CHECK(ns_capture_pull(tap, pcm.data(), step, nullptr, 0));
        if (!i)
            CHECK(*std::max_element(pcm.begin(), pcm.end()) > .001);
    }
    CHECK(!ns_capture_clear(tap) && ns_capture_pull(tap, nullptr, 0, events.data(), 1));
    CHECK(ns_capture_clear(tap));
    CHECK(ns_capture_begin(tap));
    for (int i = 0; i < 9; ++i) {
        for (int j = 0; j < 1024; ++j)
            CHECK(ns_send(tap, {NS_GAIN, 0, 0, 0, 0, 0, 0, 0, .2}));
        ns_render(tap, output.data(), 64);
    }
    const auto crowded = ns_capture_pending(tap);
    CHECK(crowded.state == NS_TAKE_FULL && crowded.frames == 512 && crowded.events == 8192);
    CHECK(ns_capture_pull(tap, pcm.data(), 512, nullptr, 0));
    for (int i = 0; i < 64; ++i)
        CHECK(ns_capture_pull(tap, nullptr, 0, events.data(), 128));
    CHECK(ns_capture_clear(tap));
    for (int i = 0; i < 32; ++i) {
        CHECK(ns_capture_begin(tap) && ns_capture_end(tap));
        ns_render(tap, output.data(), 128);
        CHECK(ns_capture_clear(tap));
    }
    for (auto e : {tap, mix, lead, band})
        ns_destroy(e);
    std::puts("PASS: isolated live stems, monitor equality, exact events, wrap, overflow, 32 restarts");
}
