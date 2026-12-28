#include <node_api.h>
#include "capture.h"
#include <stdexcept>

namespace {
void check(napi_status result) {
    if (result != napi_ok)
        throw std::runtime_error("无法创建分轨缓冲区");
}
template <typename T>
T *buffer(napi_env env, napi_value object, const char *key, napi_typedarray_type type, size_t length) {
    napi_value backing, view;
    void *data = nullptr;
    check(napi_create_arraybuffer(env, length * sizeof(T), &data, &backing));
    check(napi_create_typedarray(env, type, length, backing, 0, &view));
    check(napi_set_named_property(env, object, key, view));
    return static_cast<T *>(data);
}
} // namespace

// 在宿主线程一次取走已提交的数据。只有尾块取走后，才允许下一次录音。
napi_value capture_block(napi_env env, ns_engine *engine) {
    const auto block = ns_capture_pending(engine);
    napi_value out;
    check(napi_create_object(env, &out));
    const auto put = [&](const char *name, double value) {
        napi_value number;
        check(napi_create_double(env, value, &number));
        check(napi_set_named_property(env, out, name, number));
    };
    put("state", block.state);
    put("origin", static_cast<double>(block.origin));
    auto *samples =
        buffer<float>(env, out, "samples", napi_float32_array, block.frames * NS_TAKE_CHANNELS);
    auto *events =
        buffer<double>(env, out, "events", napi_float64_array, block.events * NS_TAKE_FIELDS);
    if (block.state && !ns_capture_pull(engine, samples, block.frames, events, block.events))
        throw std::runtime_error("无法提取录音片段");
    if (block.state >= NS_TAKE_DONE && !ns_capture_clear(engine))
        throw std::runtime_error("无法结束录音");
    return out;
}
