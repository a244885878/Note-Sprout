#pragma once
#include <array>

namespace piano {
// 每根虚拟琴弦保留两个正交分量。所有系数在打开设备前准备。
class Strings {
    struct Mode {
        double cosine = 0, sine = 0, closed = 0, extra = 0, drive = 0;
        double pan = 0, x = 0, y = 0;
    };
    std::array<Mode, 88> modes{};
    unsigned count = 0, remaining = 0, cutoff = 0;
    unsigned lifetime, fade;
    double low = 0, follow;
    void reset();

  public:
    explicit Strings(unsigned rate);
    bool active() const {
        return remaining > 0;
    }
    void silence();
    void apply(float *stereo, unsigned frames, float pedal);
};
} // namespace piano
