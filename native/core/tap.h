#pragma once
#include "capture.h"
#include <algorithm>
#include <atomic>
#include <vector>

namespace capture {
// 单写单读。写端是设备回调，读端是控制线程，双方只在完整数据可用后发布游标。
template <typename T, unsigned width, unsigned capacity> struct Ring {
    static_assert((capacity & (capacity - 1)) == 0);
    std::vector<T> data = std::vector<T>(width * capacity);
    uint64_t head = 0, tail = 0;
    std::atomic<uint64_t> consumed{0}, ready{0};

    bool fits(unsigned count) const {
        return tail - consumed.load(std::memory_order_acquire) + count <= capacity;
    }
    T *at(uint64_t index) {
        return data.data() + (index & (capacity - 1)) * width;
    }
    void publish() {
        ready.store(tail, std::memory_order_release);
    }
    unsigned available() const {
        return static_cast<unsigned>(ready.load(std::memory_order_acquire) - head);
    }
    void read(T *target, unsigned count) {
        if (!count)
            return;
        const auto first = std::min(count, capacity - static_cast<unsigned>(head & (capacity - 1)));
        std::copy_n(at(head), first * width, target);
        if (count > first)
            std::copy_n(at(head + first), (count - first) * width, target + first * width);
        head += count;
        consumed.store(head, std::memory_order_release);
    }
};

struct Tap {
    // 只在用户开始录音时分配。48 kHz 下可承受约 5.46 秒的控制线程阻塞。
    Ring<float, NS_TAKE_CHANNELS, 262144> audio;
    Ring<double, NS_TAKE_FIELDS, 8192> actions;
    std::atomic<int> state{NS_TAKE_ARMED};
    uint64_t origin = 0;
    bool stopping = false; // 仅控制线程使用
    void begin(uint64_t cursor) {
        origin = cursor;
        state.store(NS_TAKE_RUNNING, std::memory_order_release);
    }
    bool record(uint64_t cursor, const ns_command &c, bool band, float depth) {
        if (!actions.fits(1))
            return false;
        auto p = actions.at(actions.tail++);
        p[0] = static_cast<double>(cursor - origin);
        p[1] = c.op;
        p[2] = c.id;
        p[3] = c.zone;
        p[4] = c.midi;
        p[5] = c.manual;
        p[6] = c.at;
        p[7] = c.length;
        p[8] = c.offset;
        p[9] = c.velocity;
        p[10] = band;
        p[11] = depth;
        return true;
    }
    float *channel(unsigned i, bool band) {
        return audio.at(audio.tail + i) + (band ? 2 : 0);
    }
    bool prepare(unsigned frames) {
        if (!audio.fits(frames))
            return false;
        for (unsigned i = 0; i < frames; ++i)
            std::fill_n(channel(i, false), NS_TAKE_CHANNELS, 0.f);
        return true;
    }
    void commit(unsigned frames) {
        audio.tail += frames;
        actions.publish();
        audio.publish();
    }
    void finish(int reason) {
        commit(0);
        state.store(reason, std::memory_order_release);
    }
    ns_take pending() const {
        const int code = state.load(std::memory_order_acquire);
        if (code == NS_TAKE_ARMED)
            return {code, 0, 0, 0};
        return {code, origin, audio.available(), actions.available()};
    }
};
} // namespace capture
