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
    NS_SILENCE,
    NS_PROFILE
} ns_op;
// NS_PROFILE 的 zone 使用以下位，0 保留最初的采样器。只影响后续触键。
enum { NS_TUNE = 1, NS_DECAY = 2, NS_SHALLOW = 8, NS_HALF = 16, NS_DEEP = 24, NS_STRINGS = 32 };
// NS_PEDAL 的 manual 表示踩下，velocity 可指定 0 到 1 的踏板深度。
// 踩下且未指定深度（0）时采用当前预设，原声默认全踏。
// NS_BACKING 的 velocity 为本次伴奏增益，0 表示默认原始音量。
// 仅传给 ns_swap_bank。每键一份最多 350 毫秒的独立松键录音。
enum { NS_KEY_UP = 4 };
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
// 仅限启动前。每个控制点为一对 [录音时间（秒）, 音分校正]。
int ns_piano(ns_engine *, int zone, const double *pairs, int count);
// 非钢琴采样的录音校音点。只作用于乐队示范的主奏，不接入钢琴踏板和共鸣。
int ns_tuning(ns_engine *, int zone, const double *pairs, int count);
// 额外准备叠加人声曲线时的持续音校正。普通触键沿用原校音。
int ns_line_tuning(ns_engine *, int zone, const double *pairs, int count);
// 仅在设备启动前注册单声道拨弦或簧片采样，不与钢琴配置混用。
enum { NS_GUITAR = 1, NS_MUSIC_BOX = 2 };
int ns_pluck(ns_engine *, int zone, int kind);
// 本机单音可在设备运行时逐个准备。切换和触键在同一队列内有序生效。
// 返回的分区号在切换成功后可用。提交空库可恢复内置音色。
int ns_stage(ns_engine *, const int16_t *planar, int frames, int channels, double hz);
void ns_discard(ns_engine *);
int ns_swap_bank(ns_engine *, int profile);
// 仅在控制端回收没有声部引用的旧采样，返回仍保留的本机采样字节数。
uint64_t ns_collect(ns_engine *);
uint64_t ns_local_starts(ns_engine *);
int ns_send(ns_engine *, ns_command command);
// 只给一个示范琴音添加有限的踏板尾音。与触键/变速指令同时入队，不改变全局踏板。
// tail 为原生时钟上的秒数，允许 0.11 至 1.2，不含按键时长。
int ns_send_with_tail(ns_engine *, ns_command command, double tail);
// 只给乐队示范的主奏设置起音目标均方根，tail 为 0 时沿用原踏板。
int ns_send_demo(ns_engine *, ns_command command, double tail, double rms);
// 乐队示范默认触键。softness 为贴键程度，before/after 为制音在音符终点前后的秒数。
// support 为连唱或伴奏增强时的额外琴身补偿上限（dB），不作用于琴槌。
typedef struct {
    double softness, before, after, support;
} ns_contour;
int ns_send_lead(ns_engine *, ns_command command, double rms, ns_contour shape);
// warmth 是前 140 ms 内同相柔触采样的混合比例，范围 0 至 1。
int ns_send_touch(ns_engine *, ns_command command, double rms, ns_contour shape, double warmth);
// 连奏使用录音中已进入稳定发声的片段，entry 为录音秒数，attack 为输入淡入秒数。
typedef struct {
    double entry, attack, before, after, end_db;
} ns_line;
int ns_send_line(ns_engine *, ns_command command, double rms, ns_line line);
// 一颗持续音内部等时分布的音分、分贝对。只在提交时读取，length 为浮点数个数。
enum { NS_LINE_POINTS = 25 };
int ns_send_line_motion(ns_engine *, ns_command command, double rms, ns_line line, const float *pairs,
                        int length);
// 单个示范音的完整演奏参数。struck 和 line 二选一，曲线在提交时复制。
// 持续音 motion 为 NS_LINE_POINTS 个音分、分贝对。击弦和敲击的 motion
// 仅传 NS_LINE_POINTS 个累计衰减量（0 到 8 dB，首点为零且不递减）。
// breath 为距离乐谱终点的秒数，drop_db 为收声时的额外衰减量，均为零时关闭。
typedef struct {
    ns_contour struck;
    double warmth;
    ns_line line;
    const float *motion;
    int length;
    double breath, drop_db;
} ns_expression;
int ns_send_expression(ns_engine *, ns_command command, double rms, ns_expression expression);
int ns_pcm(ns_engine *, const int16_t *stereo, int frames);
ns_stats ns_read(ns_engine *);
void ns_render(ns_engine *, float *stereo, unsigned frames);

#ifdef __cplusplus
}
#endif
