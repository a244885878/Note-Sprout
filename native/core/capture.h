#pragma once
#include "audio.h"

#ifdef __cplusplus
extern "C" {
#endif

// 一帧按顺序包含主奏左右、伴奏左右。保留混音前的浮点余量，不受监听音量影响。
// 一条事件为 [相对帧, 操作, id, 分区, MIDI, 手弹, 计划时刻, 时长, 偏移, 力度, 辅助声部, 踏板深度]。
enum { NS_TAKE_CHANNELS = 4, NS_TAKE_FIELDS = 12 };
enum { NS_TAKE_IDLE, NS_TAKE_ARMED, NS_TAKE_RUNNING, NS_TAKE_DONE, NS_TAKE_FULL };
typedef struct {
    int state;
    uint64_t origin;
    unsigned frames, events;
} ns_take;

// 由控制线程串行调用。开始与结束按指令队列顺序生效，读不及则停在最后一个完整块。
int ns_capture_begin(ns_engine *);
int ns_capture_end(ns_engine *);
ns_take ns_capture_pending(ns_engine *);
int ns_capture_pull(ns_engine *, float *samples, unsigned frames, double *events, unsigned count);
// 仅允许在录制已停止且数据全部取出后释放缓冲。
int ns_capture_clear(ns_engine *);
int ns_send_band(ns_engine *, ns_command);

#ifdef __cplusplus
}
#endif
