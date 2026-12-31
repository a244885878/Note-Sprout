#include <node_api.h>
#include "analysis.hpp"
#include "inspect.h"
#include "voice.h"
#include <cstdint>
#include <exception>
#include <stdexcept>

// 直接链接 src/wasm.cpp 的内存入口。独立的分析进程一次只处理一份材料，
// 共用已验证的音符检查、音高、声部与时值处理顺序，不打开音频设备。
extern "C" {
float *prepare(int samples, int count);
notesprout::Note *rows();
int perform(int reviewed);
}

namespace {
template <typename T>
const T *array(napi_env env, napi_value input, napi_typedarray_type expected, size_t &length) {
    void *data;
    napi_typedarray_type type;
    // Electron 的空视图可能使用未对齐的占位地址。仅在确实有元素要读时
    // 才检查指针，后续只有整轨基频模式允许空音符表。
    if (napi_get_typedarray_info(env, input, &type, &length, &data, nullptr, nullptr) != napi_ok ||
        type != expected || (length && (!data || reinterpret_cast<uintptr_t>(data) % alignof(T))))
        throw std::invalid_argument("复核输入格式错误");
    return static_cast<const T *>(data);
}
} // namespace

napi_value review(napi_env env, napi_callback_info info) {
    try {
        napi_value args[4];
        size_t argc = 4, samples, length;
        double mode;
        if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc != 3 ||
            napi_get_value_double(env, args[2], &mode) != napi_ok ||
            (mode != 0 && mode != 1 && mode != 2 && mode != NS_BOUNDARY && mode != NS_PITCH &&
             mode != notesprout::contourMode))
            throw std::invalid_argument("复核模式错误");
        const auto *pcm = array<int16_t>(env, args[0], napi_int16_array, samples);
        const auto *fields = array<int32_t>(env, args[1], napi_int32_array, length);
        const bool contour = mode == notesprout::contourMode;
        if (!samples || samples > 360 * notesprout::taskRate || contour != (length == 0) ||
            length > 4 * 8000 || length % 4)
            throw std::invalid_argument("复核材料长度错误");
        const size_t size = contour ? notesprout::contourFrames(static_cast<int>(samples)) : length;
        void *memory;
        napi_value buffer, result;
        if (napi_create_arraybuffer(env, size * sizeof(int32_t), &memory, &buffer) != napi_ok ||
            napi_create_typedarray(env, napi_int32_array, size, buffer, 0, &result) != napi_ok)
            throw std::runtime_error("无法创建复核结果");
        auto *out = static_cast<int32_t *>(memory);
        if (contour) {
            notesprout::voiceContour(pcm, static_cast<int>(samples), out);
            return result;
        }
        if (mode == NS_BOUNDARY || mode == NS_PITCH) {
            if (!ns_inspect(NS_INSPECT_ABI, static_cast<int>(mode), pcm, static_cast<int>(samples),
                            fields, static_cast<int>(length / 4), out))
                throw std::invalid_argument("无法独立复核人声音符");
            return result;
        }
        auto *voice = prepare(static_cast<int>(samples), static_cast<int>(length / 4));
        if (!voice)
            throw std::invalid_argument("无法准备复核材料");
        auto *notes = rows();
        for (size_t i = 0; i < length; i += 4)
            notes[i / 4] = {fields[i], fields[i + 1], fields[i + 2], fields[i + 3], -10000};
        for (size_t i = 0; i < samples; ++i)
            voice[i] = pcm[i] / 32768.f;
        if (perform(static_cast<int>(mode)) != 1)
            throw std::invalid_argument("复核音符无效");
        notes = rows();
        // 与网页 analyze 的带时间结果一致。原始人声和曲谱始终只读。
        for (size_t i = 0; i < length; i += 4) {
            const auto &n = notes[i / 4];
            out[i] = n.key;
            out[i + 1] = n.velocity;
            out[i + 2] = n.end;
            out[i + 3] = n.start;
        }
        return result;
    } catch (const std::exception &e) {
        napi_throw_error(env, nullptr, e.what());
        return nullptr;
    }
}
