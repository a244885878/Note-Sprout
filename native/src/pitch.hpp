#pragma once

#include <array>
#include <vector>

namespace notesprout {

struct PitchCheck {
    double midi;        // 独立于原谱的基频估计，0 表示没有可用证据
    double confidence;  // 0..1，周期、谐波纯度与音内稳定度的联合指标
    int suggested;      // 证据不足时返回传入的 MIDI 键
};

// mono 为归一化人声分轨，notes 每项为 {起点毫秒, 终点毫秒, MIDI}。
// 不重排、不合并音符。调用方只应采纳自动识别谱的建议，保留人工修订。
std::vector<PitchCheck> checkPitch(const std::vector<float>& mono, int sampleRate,
                                  const std::vector<std::array<int, 3>>& notes);

}  // namespace notesprout
