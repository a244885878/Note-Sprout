#pragma once
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define NS_AUDIO_ABI 1
typedef struct ns_engine ns_engine;
typedef enum {
    NS_NOTE,
    NS_RELEASE,
    NS_RETIME,
    NS_PEDAL,
    NS_GAIN,
    NS_BACKING,
    NS_STOP_BACKING,
    NS_SILENCE
} ns_op;
typedef struct {
    ns_op op;
    uint32_t id;
    int zone, midi, manual;
    double at, length, offset, velocity;
} ns_command;
typedef struct {
    uint64_t frames, started, dropped, backing_frames;
    uint32_t voices, peak_voices;
    float peak;
} ns_stats;

// 时间均为设备启动后的秒数，按键的 at=0 表示下一个可写采样帧。
// 注册采样仅限设备启动前。其余控制调用由单一生产者串行执行。
ns_engine *ns_create(int abi, unsigned rate);
void ns_destroy(ns_engine *engine);
int ns_zone(ns_engine *, const int16_t *planar, int frames, int channels, int loop, double hz);
int ns_send(ns_engine *, ns_command command);
int ns_pcm(ns_engine *, const int16_t *stereo, int frames);
ns_stats ns_read(ns_engine *);
void ns_render(ns_engine *, float *stereo, unsigned frames);

#ifdef __cplusplus
}
#endif
