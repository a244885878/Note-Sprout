#include "../src/phrase.hpp"

#include <cmath>
#include <iostream>
#include <stdexcept>

namespace {
using notesprout::Note;

void require(bool ok, const char* message) {
    if (!ok) throw std::runtime_error(message);
}

// 只在末尾一秒生成测试信号，前面保持静音。时间索引回绕会把有声段读成静音。
void checkPhrase(int rate, int offset, int trim) {
    const auto frame = [=](int ms) {
        return static_cast<std::size_t>((offset + ms) * 1LL * rate / 1000);
    };
    std::vector<float> voice(frame(1000) - trim);
    const auto first = frame(0), gap = frame(410), resume = frame(450);
    for (auto i = first; i < voice.size(); ++i) {
        if (i < gap || i >= resume)
            voice[i] = static_cast<float>(.25 * std::sin(6.283185307179586 * 250 * (i - first) / rate));
    }
    std::vector<Note> notes{
        {0, 200, 60, 70, -3000}, {230, 410, 61, 70, -2200},
        {450, 630, 60, 70, -2500}, {660, 870, 60, 70, -2500},
        {900, 1000, 62, 70, -2500},
    };
    for (auto& n : notes) {
        n.start += offset;
        n.end += offset;
    }
    const auto original = notes;
    notesprout::shapePhrase(voice, rate, notes);
    require(notes.size() == original.size(), "note count");
    for (std::size_t i = 0; i < notes.size(); ++i) {
        require(notes[i].key == original[i].key && notes[i].start == original[i].start,
                "pitch or onset changed");
    }
    require(notes[0].end == notes[1].start, "continuous voice");
    require(notes[0].velocity > 70 && notes[1].velocity < 70, "attack balance");
    require(notes[1].end == original[1].end, "breath");
    require(notes[2].end == original[2].end, "same-key repeat");
    require(notes[3].end == notes[4].start && notes[4].end == offset + 1000, "final note");
}
}  // namespace

int main() {
    for (int rate : {8000, 16000, 22050, 44100, 48000}) {
        checkPhrase(rate, 0, 0);
        checkPhrase(rate, 17, 1);
    }
    checkPhrase(22050, 194500, 0);
    checkPhrase(22050, 359000, 0);
    checkPhrase(22050, 359000, 21);
    std::cout << "phrase checks passed\n";
}
