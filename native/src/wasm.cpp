#include "analysis.hpp"
#include "articulation.hpp"

#include <cstdint>
#include <type_traits>

namespace {
using notesprout::Note;
static_assert(std::is_standard_layout_v<Note> && sizeof(Note) == 5 * sizeof(std::int32_t));
std::vector<float> voice;
std::vector<Note> notes;

bool ready() {
    if (voice.empty() || notes.empty()) return false;
    int previous = 0;
    for (const auto& n : notes) {
        if (!notesprout::validNote(n, previous, static_cast<int>(voice.size()))) return false;
        previous = n.end;
    }
    return true;
}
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
    if (!ready()) return 0;
    notesprout::analyzeNotes(voice, notes);
    return 1;
}

// 网页先确定键位和时值，再由真实播放器测量力度。旧版已复核的自动谱
// 只补做时值处理，不叠加第二次音高校正或改动手工触键。
EXPORT(perform) int perform(int reviewed) {
    if (!ready()) return 0;
    if (!reviewed) notesprout::analyzeNotes(voice, notes);
    notesprout::articulate(voice, notesprout::taskRate, notes);
    return ready() ? 1 : 0;
}
