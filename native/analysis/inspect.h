#pragma once
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define NS_INSPECT_ABI 1
enum { NS_BOUNDARY = 3 };
// 22.05 kHz 单声道人声。每个原谱音符占四个整数：起止毫秒、键位、力度。
// 结果与桌面导入复核一致，依次为键位、力度、结束和开始毫秒。返回 0 表示失败。
int ns_inspect(int abi, int mode, const int16_t *voice, int samples, const int32_t *fields, int count,
               int32_t *output);

#ifdef __cplusplus
}
#endif
