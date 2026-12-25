#include "phrase.hpp"
#include "pitch.hpp"

#include <algorithm>
#include <cerrno>
#include <cmath>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>

namespace fs = std::filesystem;

namespace {
constexpr int sampleRate = 22050;
constexpr int maxSamples = 360 * sampleRate;
constexpr auto invalid = "任务不完整或格式有误，请从音芽重新下载任务。";
using notesprout::Note;

struct Task {
    std::string source, score;
    std::vector<Note> notes;
    std::vector<float> voice;
};

std::string line(std::istream& input) {
    char buffer[96];
    if (!input.getline(buffer, sizeof buffer) || input.eof() ||
        input.gcount() != static_cast<std::streamsize>(std::char_traits<char>::length(buffer) + 1))
        throw std::runtime_error(invalid);
    return buffer;
}

std::string fingerprint(std::istream& input) {
    const auto key = line(input);
    if (key.size() != 64 || key.find_first_not_of("0123456789abcdef") != std::string::npos)
        throw std::runtime_error(invalid);
    return key;
}

template <class... Fields>
void readRow(std::istream& input, Fields&... fields) {
    std::istringstream row(line(input));
    if (!(row >> ... >> fields) || !row.eof()) throw std::runtime_error(invalid);
}

Task readTask(std::istream& input) {
    Task task;
    if (line(input) != "NOTESPROUT-1") throw std::runtime_error(invalid);
    task.source = fingerprint(input);
    task.score = fingerprint(input);
    int count, samples;
    readRow(input, count, samples);
    if (count < 1 || count > 8000 || samples < 1 || samples > maxSamples)
        throw std::runtime_error(invalid);
    int previous = 0;
    for (int i = 0; i < count; ++i) {
        Note note;
        readRow(input, note.start, note.end, note.key, note.velocity, note.pianoLevel);
        if (note.start < previous || note.end < note.start ||
            note.end > (samples * 1000LL + sampleRate - 1) / sampleRate || note.end - note.start < 30 ||
            note.key < 21 || note.key > 108 || note.velocity < 1 || note.velocity > 127 ||
            note.pianoLevel < -10000 || note.pianoLevel > 0)
            throw std::runtime_error(invalid);
        task.notes.push_back(note);
        previous = note.end;
    }
    std::vector<unsigned char> pcm(2 * samples);
    if (!input.read(reinterpret_cast<char*>(pcm.data()), 2 * samples) ||
        input.peek() != std::char_traits<char>::eof() || input.bad())
        throw std::runtime_error(invalid);
    task.voice.resize(samples);
    for (int i = 0; i < samples; ++i) {
        const int value = pcm[2 * i] + 256 * pcm[2 * i + 1];
        task.voice[i] = static_cast<float>(value > 32767 ? value - 65536 : value) / 32768;
    }
    return task;
}

std::string analyze(Task task) {
    std::vector<std::array<int, 3>> keys;
    for (const auto& note : task.notes) keys.push_back({note.start, note.end, note.key});
    const auto pitch = notesprout::checkPitch(task.voice, sampleRate, keys);
    for (std::size_t i = 0; i < keys.size(); ++i) task.notes[i].key = pitch[i].suggested;
    notesprout::shapePhrase(task.voice, sampleRate, task.notes);
    std::ostringstream result;
    result << "{\"version\":1,\"source\":\"" << task.source << "\",\"score\":\"" << task.score
           << "\",\"notes\":[";
    bool first = true;
    for (const auto& note : task.notes) {
        if (!first) result << ',';
        first = false;
        result << '[' << note.key << ',' << note.velocity << ',' << note.end << ']';
    }
    result << "]}\n";
    return result.str();
}

fs::path save(const fs::path& input, const std::string& result) {
    for (int i = 1; i <= 999; ++i) {
        auto path = input;
        path.replace_extension();
        if (i > 1) path += " (" + std::to_string(i) + ")";
        path += ".nsresult";
        // 两个窗口同时运行也不能覆盖其他任务的结果。
#ifdef _WIN32
        auto* file = _wfopen(path.c_str(), L"wbx");
#else
        auto* file = std::fopen(path.c_str(), "wbx");
#endif
        if (!file) {
            if (errno == EEXIST) continue;
            break;
        }
        const auto size = std::fwrite(result.data(), 1, result.size(), file);
        if (std::fclose(file) || size != result.size()) {
            std::error_code ec;
            fs::remove(path, ec);
            break;
        }
        return path;
    }
    throw std::runtime_error("无法保存结果，请检查任务所在文件夹的写入权限和剩余空间。");
}

void selfTest() {
    const std::string hash(64, 'a');
    std::istringstream stream("NOTESPROUT-1\n" + hash + "\n" + hash +
                              "\n1 4410\n0 200 60 68 -2300\n" + std::string(8820, '\0'));
    if (analyze(readTask(stream)).find("[[60,68,200]]") == std::string::npos)
        throw std::runtime_error("引擎自检失败。");
}
}  // namespace

#ifdef _WIN32
int wmain(int argc, wchar_t** argv) {
#else
int main(int argc, char** argv) {
#endif
    try {
        if (argc != 2) throw std::runtime_error("请选择一个网页导出的 .nsjob 任务。");
        const fs::path arg(argv[1]);
        if (arg == "--self-test") {
            selfTest();
            return 0;
        }
        const auto path = fs::absolute(arg);
        auto ext = path.extension().u8string();
        for (auto& c : ext) if (c >= 'A' && c <= 'Z') c += 'a' - 'A';
        if (ext != ".nsjob" || !fs::is_regular_file(path) || fs::file_size(path) > 17000000)
            throw std::runtime_error("请选择有效的 .nsjob 任务。");
        std::ifstream input(path, std::ios::binary);
        if (!input) throw std::runtime_error("无法读取任务，请检查文件权限。");
        const auto output = save(path, analyze(readTask(input)));
        std::cout << output.u8string() << '\n';
        return 0;
    } catch (const fs::filesystem_error&) {
        std::cerr << "无法访问任务文件夹，请将任务复制到可读写的目录。\n";
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
    }
    return 1;
}
