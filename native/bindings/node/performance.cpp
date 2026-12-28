#include <node_api.h>
#include "phrasing.h"
#include <cmath>
#include <cstdint>

napi_value phrasing(napi_env env, napi_callback_info info) {
    napi_value args[3], buffer, result;
    size_t argc = 3, length;
    double beat;
    napi_typedarray_type type;
    void *data, *memory;
    if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc != 2 ||
        napi_get_value_double(env, args[0], &beat) != napi_ok || !(beat >= 150000 && beat <= 2000000) ||
        std::floor(beat) != beat ||
        napi_get_typedarray_info(env, args[1], &type, &length, &data, nullptr, nullptr) != napi_ok ||
        type != napi_int32_array || !length || length > 32000 || length % 4 || !data ||
        reinterpret_cast<uintptr_t>(data) % alignof(int32_t)) {
        napi_throw_type_error(env, nullptr, "乐句输入无效");
        return nullptr;
    }
    if (napi_create_arraybuffer(env, length * sizeof(int32_t), &memory, &buffer) != napi_ok ||
        napi_create_typedarray(env, napi_int32_array, length, buffer, 0, &result) != napi_ok ||
        !ns_phrasing(NS_PHRASE_ABI, static_cast<int>(beat), static_cast<const int32_t *>(data),
                     static_cast<int>(length / 4), static_cast<int32_t *>(memory))) {
        napi_throw_error(env, nullptr, "乐句音符不完整");
        return nullptr;
    }
    return result;
}
