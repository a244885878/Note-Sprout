#include "inspect.h"
#include "../src/analysis.hpp"
#include "../src/articulation.hpp"
#include <cmath>

namespace {
using namespace notesprout;

bool valid(const std::vector<Note> &notes, int samples) {
    int previous = 0;
    for (const auto &n : notes) {
        if (!validNote(n, previous, samples))
            return false;
        previous = n.end;
    }
    return true;
}
} // namespace

int ns_inspect(int abi, int mode, const int16_t *voice, int samples, const int32_t *fields, int count,
               int32_t *output) {
    using namespace notesprout;
    if (abi != NS_INSPECT_ABI || (mode != NS_BOUNDARY && mode != NS_PITCH) || !voice || !fields ||
        !output || !validTaskSize(samples, count))
        return 0;
    try {
        std::vector<Note> notes;
        notes.reserve(count);
        for (int i = 0; i < count * 4; i += 4)
            notes.push_back({fields[i], fields[i + 1], fields[i + 2], fields[i + 3], -10000});
        if (!valid(notes, samples))
            return 0;
        std::vector<float> mono(samples);
        for (int i = 0; i < samples; ++i)
            mono[i] = voice[i] / 32768.f;
        if (mode == NS_PITCH) {
            std::vector<std::array<int, 3>> keys;
            keys.reserve(count);
            for (const auto &n : notes)
                keys.push_back({n.start, n.end, n.key});
            const auto checks = checkPitch(mono, taskRate, keys);
            if (checks.size() != notes.size())
                return 0;
            for (int i = 0; i < count; ++i) {
                const auto &p = checks[i];
                if (!std::isfinite(p.midi) || !std::isfinite(p.confidence) || p.midi < 0 ||
                    p.midi > 127 || p.confidence < 0 || p.confidence > 1)
                    return 0;
                output[i * 4] = notes[i].key;
                output[i * 4 + 1] =
                    (p.suggested >= 21 && p.suggested <= 108) ? p.suggested : notes[i].key;
                output[i * 4 + 2] = static_cast<int32_t>(std::lround(p.midi * 100));
                output[i * 4 + 3] = static_cast<int32_t>(std::lround(p.confidence * 1000));
            }
            return 1;
        }
        // 单独评估换字位置。跳过校音、力度和叠唱修正，保留原来的音数。
        articulate(mono, taskRate, notes);
        if (!valid(notes, samples))
            return 0;
        for (int i = 0; i < count; ++i) {
            const auto &n = notes[i];
            output[i * 4] = n.key;
            output[i * 4 + 1] = n.velocity;
            output[i * 4 + 2] = n.end;
            output[i * 4 + 3] = n.start;
        }
        return 1;
    } catch (...) {
        return 0;
    }
}
