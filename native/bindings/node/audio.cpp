#include <node_api.h>
#include "capture.h"
#include "device.h"
#include <cmath>
#include <stdexcept>

napi_value capture_block(napi_env, ns_engine *);
namespace {
ns_engine *engine = nullptr;
bool running = false;
void close(void *) {
    close_device();
    running = false;
    ns_destroy(engine);
    engine = nullptr;
}

struct Args {
    napi_env env;
    size_t size = 17;
    napi_value values[17]{};
    Args(napi_env e, napi_callback_info info) : env(e) {
        napi_get_cb_info(env, info, &size, values, nullptr, nullptr);
    }
    double num(size_t i) const {
        double x;
        if (i >= size || napi_get_value_double(env, values[i], &x) != napi_ok || !std::isfinite(x))
            throw std::invalid_argument("需要有限数值");
        return x;
    }
    int integer(size_t i) const {
        const auto x = num(i);
        if (x < 0 || x > 2147483647 || x != std::floor(x))
            throw std::invalid_argument("无效整数");
        return static_cast<int>(x);
    }
    const int16_t *pcm(size_t bytes) const {
        napi_typedarray_type type;
        size_t length;
        void *data;
        if (size == 0 ||
            napi_get_typedarray_info(env, values[0], &type, &length, &data, nullptr, nullptr) !=
                napi_ok ||
            type != napi_uint8_array || length != bytes)
            throw std::invalid_argument("PCM 格式错误");
        // 清空伴奏使用空数组。V8 可为零长度视图返回无需对齐的占位地址。
        if (length == 0)
            return nullptr;
        if (!data || reinterpret_cast<uintptr_t>(data) % 2)
            throw std::invalid_argument("PCM 格式或对齐错误");
        return static_cast<const int16_t *>(data);
    }
};
napi_value number(napi_env env, double value) {
    napi_value result;
    napi_create_double(env, value, &result);
    return result;
}

enum Method {
    Init,
    Zone,
    Piano,
    Tuning,
    LineTuning,
    Pluck,
    Start,
    Send,
    Lead,
    Line,
    Band,
    BeginTake,
    EndTake,
    Pull,
    Pcm,
    Status,
    Stop,
    Render,
    Stage,
    Discard,
    Swap
};
template <Method method> napi_value call(napi_env env, napi_callback_info info) {
    try {
        Args a(env, info);
        if (method == Init) {
            close(nullptr);
            engine = ns_create(a.integer(0), 48000);
            return number(env, engine ? NS_AUDIO_ABI : 0);
        }
        if (method == Stop) {
            close(nullptr);
            return nullptr;
        }
        if (!engine)
            throw std::runtime_error("音频核心未启动");
        if (method == Stage) {
            const int frames = a.integer(1), channels = a.integer(2);
            const auto *data = a.pcm(static_cast<size_t>(frames) * channels * 2);
            return number(env, ns_stage(engine, data, frames, channels, a.num(3)));
        }
        if (method == Discard) {
            ns_discard(engine);
            return nullptr;
        }
        if (method == Swap)
            return number(env, ns_swap_bank(engine, a.integer(0)));
        if (method == Zone) {
            if (running)
                throw std::runtime_error("播放期间不能更换采样库");
            int frames = a.integer(1), channels = a.integer(2);
            auto p = a.pcm(static_cast<size_t>(frames) * channels * 2);
            return number(env, ns_zone(engine, p, frames, channels, a.integer(3), a.num(4)));
        }
        if (method == Pluck) {
            if (running)
                throw std::runtime_error("播放期间不能更换采样库");
            return number(env, ns_pluck(engine, a.integer(0), a.integer(1)));
        }
        if (method == Piano || method == Tuning || method == LineTuning) {
            size_t length;
            void *data;
            napi_typedarray_type type;
            if (running || a.size != 2 ||
                napi_get_typedarray_info(env, a.values[1], &type, &length, &data, nullptr, nullptr) !=
                    napi_ok ||
                type != napi_float64_array || length % 2 || length > 128 ||
                (length && (!data || reinterpret_cast<uintptr_t>(data) % alignof(double))))
                throw std::invalid_argument("采样校音参数无效");
            const auto configure =
                method == Piano ? ns_piano : (method == LineTuning ? ns_line_tuning : ns_tuning);
            return number(env, configure(engine, a.integer(0), static_cast<const double *>(data),
                                         static_cast<int>(length / 2)));
        }
        if (method == Start) {
            running = open_device(engine, a.size && a.integer(0) != 0);
            return number(env, running);
        }
        if (method == BeginTake)
            return number(env, ns_capture_begin(engine));
        if (method == EndTake)
            return number(env, ns_capture_end(engine));
        if (method == Pull)
            return capture_block(env, engine);
        if (method == Lead || method == Line) {
            const bool full = a.size >= 15;
            if (method == Line ? (a.size < 13 || a.size > 16)
                               : (a.size != 12 && a.size != 13 && a.size != 15 && a.size != 16))
                return number(env, 0);
            const ns_command c{NS_NOTE,
                               static_cast<uint32_t>(a.integer(0)),
                               a.integer(1),
                               a.integer(2),
                               0,
                               a.num(3),
                               a.num(4),
                               a.num(5),
                               a.num(6)};
            ns_expression phrase{};
            if (full) {
                phrase.breath = a.num(13);
                phrase.drop_db = a.num(14);
            }
            if (a.size == 14 || a.size == 16) {
                napi_typedarray_type type;
                void *data;
                size_t length;
                const size_t count = method == Lead ? NS_LINE_POINTS : 2 * NS_LINE_POINTS;
                if (napi_get_typedarray_info(env, a.values[a.size - 1], &type, &length, &data, nullptr,
                                             nullptr) != napi_ok ||
                    type != napi_float32_array || length != count || !data ||
                    reinterpret_cast<uintptr_t>(data) % alignof(float))
                    return number(env, 0);
                phrase.motion = static_cast<const float *>(data);
                phrase.length = static_cast<int>(length);
            }
            if (method == Line) {
                phrase.line = {a.num(8), a.num(9), a.num(10), a.num(11), a.num(12)};
            } else {
                phrase.struck = {a.num(8), a.num(9), a.num(10), a.num(11)};
                if (a.size >= 13)
                    phrase.warmth = a.num(12);
            }
            return number(env, ns_send_expression(engine, c, a.num(7), phrase));
        }
        if (method == Send || method == Band) {
            if (a.size < 9 || a.size > 11)
                return number(env, 0);
            const int op = a.integer(0);
            if (op > NS_PROFILE)
                throw std::invalid_argument("不支持的演奏指令");
            const ns_command c{static_cast<ns_op>(op),
                               static_cast<uint32_t>(a.integer(1)),
                               a.integer(2),
                               a.integer(3),
                               a.integer(4),
                               a.num(5),
                               a.num(6),
                               a.num(7),
                               a.num(8)};
            if (method == Band)
                return number(env, a.size == 9 && ns_send_band(engine, c));
            if (a.size == 11)
                return number(env, ns_send_demo(engine, c, a.num(9), a.num(10)));
            return number(env,
                          a.size == 10 ? ns_send_with_tail(engine, c, a.num(9)) : ns_send(engine, c));
        }
        if (method == Pcm) {
            const int frames = a.integer(1);
            return number(env, ns_pcm(engine, a.pcm(static_cast<size_t>(frames) * 4), frames));
        }
        if (method == Render) {
            // 离线任务在独立进程中执行，不允许与设备回调同时消费同一个引擎。
            const int frames = a.integer(0);
            if (running || frames < 1 || frames > 48000)
                throw std::invalid_argument("无法离线渲染该音频块");
            void *samples = nullptr;
            napi_value buffer, pcm;
            // 离线整曲检查会连续处理数万个块。只在调用期间借用指定的两声道缓冲。
            if (a.size == 2) {
                size_t length;
                napi_typedarray_type type;
                pcm = a.values[1];
                if (napi_get_typedarray_info(env, pcm, &type, &length, &samples, nullptr, nullptr) !=
                        napi_ok ||
                    type != napi_float32_array || length != static_cast<size_t>(frames) * 2 ||
                    !samples || reinterpret_cast<uintptr_t>(samples) % alignof(float))
                    throw std::invalid_argument("离线缓冲必须是等长的双声道浮点数组");
            } else if (a.size != 1 ||
                       napi_create_arraybuffer(env, frames * 2 * sizeof(float), &samples, &buffer) !=
                           napi_ok ||
                       napi_create_typedarray(env, napi_float32_array, frames * 2, buffer, 0, &pcm) !=
                           napi_ok)
                throw std::runtime_error("无法创建离线音频块");
            ns_render(engine, static_cast<float *>(samples), frames);
            return pcm;
        }
        const auto s = ns_read(engine);
        napi_value out;
        napi_create_object(env, &out);
        auto set = [&](const char *key, double value) {
            napi_set_named_property(env, out, key, number(env, value));
        };
        set("frames", s.frames);
        set("started", s.started);
        set("dropped", s.dropped);
        set("voices", s.voices);
        set("peakVoices", s.peak_voices);
        set("peak", s.peak);
        set("backingFrames", s.backing_frames);
        set("interrupted", interrupted());
        set("muted", device_muted());
        set("sampleBytes", static_cast<double>(ns_collect(engine)));
        set("sampleStarts", static_cast<double>(ns_local_starts(engine)));
        return out;
    } catch (const std::exception &e) {
        napi_throw_error(env, nullptr, e.what());
        return nullptr;
    }
}
} // namespace

napi_value phrasing(napi_env, napi_callback_info);
napi_value review(napi_env, napi_callback_info);

NAPI_MODULE_INIT() {
    auto expose = [&](const char *name, napi_callback fn) {
        napi_value value;
        napi_create_function(env, name, NAPI_AUTO_LENGTH, fn, nullptr, &value);
        napi_set_named_property(env, exports, name, value);
    };
    expose("init", call<Init>);
    expose("zone", call<Zone>);
    expose("piano", call<Piano>);
    expose("tuning", call<Tuning>);
    expose("lineTuning", call<LineTuning>);
    expose("pluck", call<Pluck>);
    expose("stage", call<Stage>);
    expose("discard", call<Discard>);
    expose("swap", call<Swap>);
    expose("start", call<Start>);
    expose("send", call<Send>);
    expose("lead", call<Lead>);
    expose("line", call<Line>);
    expose("band", call<Band>);
    expose("beginCapture", call<BeginTake>);
    expose("endCapture", call<EndTake>);
    expose("pullCapture", call<Pull>);
    expose("pcm", call<Pcm>);
    expose("render", call<Render>);
    expose("review", review);
    expose("phrasing", phrasing);
    expose("status", call<Status>);
    expose("close", call<Stop>);
    napi_add_env_cleanup_hook(env, close, nullptr);
    return exports;
}
