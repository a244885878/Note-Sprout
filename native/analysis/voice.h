#pragma once
#include <cstdint>

namespace notesprout {
constexpr int contourMode = 5;
// 22.05 kHz 单声道，每 5 ms 一帧，从第一个样本开始，不包含音频终点。
int contourFrames(int samples);
void voiceContour(const int16_t *pcm, int samples, int32_t *cents);
} // namespace notesprout
