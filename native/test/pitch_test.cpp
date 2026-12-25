#include "../src/pitch.hpp"

#include <cmath>
#include <iostream>
#include <limits>
#include <stdexcept>

namespace {
using Note = std::array<int, 3>;

void require(bool ok, const char* name) {
    if (!ok)
        throw std::runtime_error(name);
}

// 单一测试音，可选弱基音、重叠八度或匀速滑音。
void addTone(std::vector<float>& pcm, int rate, int start, int end, double midi,
             double glide = 0, double first = 1, double second = 0.4, double third = 0.2) {
    const int a = start * rate / 1000, b = end * rate / 1000;
    double phase = 0;
    for (int i = a; i < b; ++i) {
        const double key = midi + glide * (i - a) / (b - a);
        phase += 6.283185307179586 * 440 * std::exp2((key - 69) / 12) / rate;
        pcm.at(i) += static_cast<float>(0.2 * (first * std::sin(phase) +
            second * std::sin(2 * phase) + third * std::sin(3 * phase)));
    }
}

void basic(int rate) {
    std::vector<float> pcm(rate, 0);
    addTone(pcm, rate, 0, 300, 60);
    addTone(pcm, rate, 300, 600, 60, 0, 0.35, 1, 0.45);
    addTone(pcm, rate, 600, 900, 60, 4);
    const auto out = notesprout::checkPitch(pcm, rate, {
        {0, 300, 59}, {300, 600, 60}, {600, 900, 60}, {900, 1000, 59},
        {0, 80, 61}, {-10, 90, 61}, {900, 1200, 62}, {500, 500, 63},
    });
    require(out.size() == 8, "output size");
    require(std::abs(out[0].midi - 60) < 0.04 && out[0].suggested == 60, "stable semitone");
    require(std::abs(out[1].midi - 60) < 0.04, "louder second harmonic");
    require(out[2].suggested == 60, "glide");
    require(out[3].confidence == 0 && out[3].suggested == 59, "silence");
    require(out[4].suggested == 61, "short ornament");
    for (int i = 5; i < 8; ++i)
        require(out[i].confidence == 0, "invalid times");
}

void octave() {
    constexpr int rate = 16000;
    std::vector<float> pcm(rate, 0);
    addTone(pcm, rate, 0, 1000, 60);
    const std::vector<Note> row{{0, 300, 60}, {300, 600, 48}, {600, 900, 60}};
    const auto clean = notesprout::checkPitch(pcm, rate, row);
    require(clean[1].suggested == 60, "isolated octave");
    const auto single = notesprout::checkPitch(pcm, rate, {{300, 600, 48}});
    require(single[0].suggested == 48, "octave without context");
    addTone(pcm, rate, 300, 600, 48);
    const auto mix = notesprout::checkPitch(pcm, rate,
        {{0, 300, 60}, {300, 600, 60}, {600, 900, 60}});
    require(mix[1].suggested == 60, "octave overlap");
}

void repeats() {
    constexpr int rate = 8000;
    std::vector<float> pcm(22 * rate, 0);
    std::vector<Note> notes;
    for (int pass = 0; pass < 4; ++pass) {
        const int start = pass * 6000;
        addTone(pcm, rate, start, start + 3000, pass == 0 ? 60.6 : pass == 3 ? 60 : 61);
        for (int i = 0; i < 13; ++i) {
            const int at = start + 220 * i;
            notes.push_back({at, at + 220, i == 6 && (pass == 0 || pass == 3) ? 60 : 61});
        }
        const auto out = notesprout::checkPitch(pcm, rate, notes);
        require(out[6].suggested == (pass == 2 ? 61 : 60), "repeat votes or counterexample");
    }
}
}  // namespace

int main() {
    for (const int rate : {8000, 16000, 22050, 44100, 48000})
        basic(rate);
    octave();
    repeats();
    std::vector<float> bad(8000, std::numeric_limits<float>::quiet_NaN());
    require(notesprout::checkPitch(bad, 8000, {{0, 300, 60}})[0].confidence == 0, "NaN");
    require(notesprout::checkPitch(bad, 0, {{0, 300, 60}})[0].confidence == 0, "bad rate");
    std::cout << "pitch checks passed\n";
}
