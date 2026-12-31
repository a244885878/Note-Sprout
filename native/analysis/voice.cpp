#include "voice.h"
#include "../src/analysis.hpp"
#include "world/dio.h"
#include "world/harvest.h"
#include <algorithm>
#include <cmath>
#include <stdexcept>
#include <vector>

namespace notesprout {
constexpr int framesPerSecond = 200;

int contourFrames(int samples) {
    if (samples <= 0 || samples > 360 * taskRate)
        throw std::invalid_argument("人声时长无效");
    return (samples * framesPerSecond + taskRate - 1) / taskRate;
}

void voiceContour(const int16_t *pcm, int samples, int32_t *cents) {
    const int count = contourFrames(samples);
    DioOption options;
    InitializeDioOption(&options);
    options.f0_floor = 65;
    options.f0_ceil = 1050;
    options.frame_period = 1000. / framesPerSecond;
    options.speed = 2;
    HarvestOption harmonics;
    InitializeHarvestOption(&harmonics);
    harmonics.f0_floor = options.f0_floor;
    harmonics.f0_ceil = options.f0_ceil;
    harmonics.frame_period = options.frame_period;
    // 每次只处理十秒，两侧各保留一秒上下文。以整秒计算起点，避免逐帧截断
    // 110.25 个采样造成整曲漂移。切片重叠处只写中心区，不重复起音。
    constexpr int block = 10 * taskRate;
    for (int from = 0; from < samples; from += block) {
        const int left = std::max(0, from - taskRate);
        const int right = std::min(samples, from + block + taskRate);
        const int start = from / taskRate * framesPerSecond;
        const int stop = std::min(count, start + 10 * framesPerSecond);
        const int offset = (from - left) / taskRate * framesPerSecond;
        const int length = std::max(right - left, taskRate / 4);
        std::vector<double> voice(length);
        for (int i = left; i < right; ++i)
            voice[i - left] = pcm[i] / 32768.;
        const int n = GetSamplesForDIO(taskRate, length, options.frame_period);
        if (n < offset + stop - start || n != GetSamplesForHarvest(taskRate, length, options.frame_period))
            throw std::runtime_error("基频帧数不符");
        std::vector<double> time(n), rough(n), hz(n);
        // 用多个泛音追踪人声基频。低声区的基音较弱时，仅靠过零间距
        // 容易追到二次谐波，在同一句中跳高八度。
        Harvest(voice.data(), length, taskRate, &harmonics, time.data(), hz.data());
        Dio(voice.data(), length, taskRate, &options, time.data(), rough.data());
        for (int i = start; i < stop; ++i) {
            const int k = offset + i - start;
            // 纯音几乎没有泛音。只在 Harvest 没有检出、且 DIO 在
            // 相邻 20 ms 内稳定在约 3 音分以内时补入，不用其覆盖人声。
            bool steady = hz[k] <= 0 && k >= 2 && k + 2 < n && rough[k] > 0;
            for (int j = k - 2; steady && j <= k + 2; ++j)
                steady = std::abs(rough[j] - rough[k]) <= .00175 * rough[k];
            const double f = steady ? rough[k] : hz[k];
            cents[i] = f >= options.f0_floor && f <= options.f0_ceil
                           ? static_cast<int32_t>(std::lround(6900 + 1200 * std::log2(f / 440)))
                           : 0;
        }
    }
}
} // namespace notesprout
