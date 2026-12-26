#include "analysis.hpp"
#include "articulation.hpp"
#include "lead.hpp"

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

// 网页先确定键位和时值，再由真实播放器测量力度。旧复核谱不重跑旧的音高
// 和力度算法，已有乐句时值的谱只补做声部判断。文件交换仍走 analyze。
EXPORT(perform) int perform(int reviewed) {
    if (!ready() || reviewed < 0 || reviewed > 2) return 0;
    const auto input = notes;
    if (reviewed == 0) notesprout::analyzeNotes(voice, notes);
    // 两种判断都基于输入谱，纠错不会在同一键上叠加。
    notesprout::lead::review(voice, notesprout::taskRate, input, notes);
    if (reviewed < 2) notesprout::articulate(voice, notesprout::taskRate, notes);
    return ready() ? 1 : 0;
}
