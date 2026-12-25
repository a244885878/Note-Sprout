#pragma once

#include "phrase.hpp"
#include "pitch.hpp"

namespace notesprout {

// 文件任务和网页内存任务共用相同的采样率、边界和复核顺序。
inline constexpr int taskRate = 22050;

inline bool validTaskSize(int samples, int count) {
    return samples >= 1 && samples <= 360 * taskRate && count >= 1 && count <= 8000;
}

inline bool validNote(const Note& note, int previousEnd, int samples) {
    const auto limit = (samples * 1000LL + taskRate - 1) / taskRate;
    return note.start >= previousEnd && note.end >= note.start &&
           note.end <= limit && note.end - note.start >= 30 &&
           note.key >= 21 && note.key <= 108 && note.velocity >= 1 && note.velocity <= 127 &&
           note.pianoLevel >= -10000 && note.pianoLevel <= 0;
}

inline void analyzeNotes(const std::vector<float>& voice, std::vector<Note>& notes) {
    std::vector<std::array<int, 3>> keys;
    keys.reserve(notes.size());
    for (const auto& note : notes) keys.push_back({note.start, note.end, note.key});
    const auto pitch = checkPitch(voice, taskRate, keys);
    for (std::size_t i = 0; i < keys.size(); ++i) notes[i].key = pitch[i].suggested;
    shapePhrase(voice, taskRate, notes);
}

}  // namespace notesprout
