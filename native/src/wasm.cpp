#include "analysis.hpp"

#include <cstdint>
#include <type_traits>

namespace {
using notesprout::Note;
static_assert(std::is_standard_layout_v<Note> && sizeof(Note) == 5 * sizeof(std::int32_t));
std::vector<float> voice;
std::vector<Note> notes;
}  // namespace

#ifdef __wasm__
#define EXPORT(name) extern "C" __attribute__((export_name(#name)))
#else
#define EXPORT(name) extern "C"
#endif

EXPORT(prepare) float* prepare(int samples, int count) {
    // 保留已分配的容量，但每次都先清空任务，避免准备失败后复用旧谱。
    voice.clear();
    notes.clear();
    if (!notesprout::validTaskSize(samples, count)) return nullptr;
    voice.resize(samples);
    notes.resize(count);
    return voice.data();
}

EXPORT(rows) Note* rows() {
    return notes.empty() ? nullptr : notes.data();
}

EXPORT(analyze) int analyze() {
    if (voice.empty() || notes.empty()) return 0;
    int previous = 0;
    for (const auto& n : notes) {
        if (!notesprout::validNote(n, previous, static_cast<int>(voice.size()))) return 0;
        previous = n.end;
    }
    notesprout::analyzeNotes(voice, notes);
    return 1;
}
