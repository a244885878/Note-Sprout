#pragma once
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define NS_PHRASE_ABI 1
enum { NS_REGULAR = 0, NS_ACCENT = 1, NS_PASSING = 2 };
// 每行四个整数。输入起止毫秒、MIDI 键位、力度。输出从 0 开始的句号、
// 主次音标记、增益变化（百分之一 dB）、收音调整毫秒。输入输出不可重叠。
// 不读取音频、歌词和文件，不在音频回调中执行。返回 0 时不使用结果。
int ns_phrasing(int abi, int beat_us, const int32_t *notes, int count, int32_t *result);

#ifdef __cplusplus
}
#endif
