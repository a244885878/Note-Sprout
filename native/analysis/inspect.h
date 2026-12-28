#pragma once
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define NS_INSPECT_ABI 1
enum { NS_BOUNDARY = 3, NS_PITCH = 4 };
// 22.05 kHz 单声道人声。每个原谱音符占四个整数：起止毫秒、键位、力度。
// NS_BOUNDARY 输出键位、力度、结束和开始毫秒。
// NS_PITCH 输出原键、建议键、基频估计（MIDI × 100）、稳定度（千分值）。
// 基频估计 0 表示没有证据。每行四个整数。返回 0 表示失败。
int ns_inspect(int abi, int mode, const int16_t *voice, int samples, const int32_t *fields, int count,
               int32_t *output);

#ifdef __cplusplus
}
#endif
