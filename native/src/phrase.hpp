#pragma once

#include <vector>

namespace notesprout {

struct Note {
    int start, end, key, velocity;
    int pianoLevel;  // 网页钢琴实际渲染的字头电平，单位 0.01 dBFS
};

// 输入已按时间排序的单声部音符，时间单位为毫秒。保留每个字头和原来的键数。
void shapePhrase(const std::vector<float>& voice, int sampleRate, std::vector<Note>& notes);

}  // namespace notesprout
