#include "device.h"
#include <atomic>
#define MA_NO_NULL
#define MA_NO_DECODING
#define MA_NO_ENCODING
#define MA_NO_ENGINE
#define MA_NO_NODE_GRAPH
#define MA_NO_GENERATION
#define MINIAUDIO_IMPLEMENTATION
#include "miniaudio.h"

namespace {
ma_device device{};
bool opened = false;
std::atomic<bool> changed{false};

void output(ma_device *d, void *out, const void *, ma_uint32 frames) {
    ns_render(static_cast<ns_engine *>(d->pUserData), static_cast<float *>(out), frames);
}
void notification(const ma_device_notification *n) {
    if (n->type == ma_device_notification_type_rerouted ||
        n->type == ma_device_notification_type_interruption_began ||
        n->type == ma_device_notification_type_stopped)
        changed = true;
}
} // namespace

void close_device() {
    if (opened)
        ma_device_uninit(&device);
    opened = false;
}
bool interrupted() {
    return changed.exchange(false);
}
bool device_muted() {
    float volume = 1;
    return opened && ma_device_get_master_volume(&device, &volume) == MA_SUCCESS && volume == 0;
}
bool open_device(ns_engine *e, bool muted) {
    close_device();
    changed = false;
    auto config = ma_device_config_init(ma_device_type_playback);
    config.playback.format = ma_format_f32;
    config.playback.channels = 2;
    config.sampleRate = 48000;
    config.periodSizeInFrames = 128;
    config.performanceProfile = ma_performance_profile_low_latency;
    config.dataCallback = output;
    config.notificationCallback = notification;
    config.pUserData = e;
    if (ma_device_init(nullptr, &config, &device) != MA_SUCCESS)
        return false;
    opened = true;
    // 仅静音当前应用的输出流。回调仍处理真实采样并记录混音峰值。
    if (muted && (ma_device_set_master_volume(&device, 0) != MA_SUCCESS || !device_muted())) {
        close_device();
        return false;
    }
    if (ma_device_start(&device) == MA_SUCCESS)
        return true;
    close_device();
    return false;
}
