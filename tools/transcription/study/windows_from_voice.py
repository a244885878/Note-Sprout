"""在读取任何预测之前，仅按分离人声选段。输出五个原速毫秒时间窗。"""
from argparse import ArgumentParser
import json
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.signal import find_peaks, resample_poly


def select(pcm, *, additional=False):
    if pcm.ndim != 1 or not 50 * 22050 <= len(pcm) <= 360 * 22050:
        raise ValueError("需要 50 至 360 秒的单声道样本")
    x = resample_poly(pcm.astype("float32") / 32768, 8000, 22050)
    frames = np.lib.stride_tricks.sliding_window_view(x, 320)[::80]
    energy = 20 * np.log10(np.maximum(1e-6, np.sqrt((frames ** 2).mean(axis=1))))
    gate = np.percentile(energy, 90) - 22
    active = energy[3:] > gate
    if not active.any() or not np.any(pcm):
        raise ValueError("没有检测到有效输入")
    spectrum = np.abs(np.fft.rfft(frames * np.hanning(320).astype("float32"), n=512, axis=1))[:, 7:235]
    levels = np.log1p(spectrum / (np.percentile(spectrum, 85) + 1e-7))
    flux = gaussian_filter1d(np.maximum(0, levels[3:] - levels[:-3]).mean(axis=1), 1.3)
    peaks = find_peaks(
        flux, height=np.percentile(flux[active], 62), distance=10, prominence=np.median(flux) * .32,
    )[0] + 3
    peaks = peaks[energy[peaks] > gate]
    # 整秒起点。覆盖率、频谱峰、近邻峰对、平均线性幅度均取自同一个窗口。
    windows = []
    for t in range(5, len(energy) // 100 - 7):
        start = t * 100
        block = energy[start:start + 600]
        positions = peaks[(peaks >= start) & (peaks < start + 600)]
        pairs = int((np.diff(positions) <= 21).sum())
        windows.append((t, np.mean(block > gate), len(positions), pairs, np.mean(np.power(10., block / 20.))))
    selected = []

    def remaining():
        available = [w for w in windows if all(abs(w[0] - v[0]) >= 8 for v in selected)]
        if not available:
            raise ValueError("录音没有足够的互不重叠完整窗口")
        return available

    def prefer_voiced(options):
        if not options:
            raise ValueError("某一分段缺少可用片段")
        return [w for w in options if w[1] >= .73] or options

    for third in range(3):
        group = [w for w in remaining() if (w[0] - windows[0][0]) * 3 // len(windows) == third]
        selected.append(max(prefer_voiced(group), key=lambda w: (w[2] + w[3], w[1], -w[0])))
    candidates = prefer_voiced(remaining())
    count = np.percentile([w[2] for w in candidates], 33)
    selected.append(max(candidates, key=lambda w: (-abs(count - w[2]), w[1], -w[3], -w[0])))
    selected.append(min(remaining(), key=lambda w: w[4]))
    kinds = ("fast", "fast", "fast", "ordinary", "quiet")
    if additional:
        # 补测仍是原录音，不能拆到训练和测试两侧。避开首轮全部窗口。
        for q in (95, 85, 75, 50, 20):
            available = remaining()
            choices = [w for w in available if w[1] >= .78] or available
            target = np.percentile([w[2] + w[3] for w in choices], q)
            selected.append(max(choices, key=lambda w: (-abs(w[2] + w[3] - target), w[1], w[4], -w[0])))
        selected = selected[5:]
        kinds = ("fast", "fast", "fast", "ordinary", "ordinary")
    return sorted([
        {"kind": kind, "start": 1000 * t, "end": 1000 * (t + 6)}
        for kind, (t, *_) in zip(kinds, selected)
    ], key=lambda s: s["start"])


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("vocal", type=Path, help="22,050 Hz 有符号 16 位小端单声道 PCM")
    parser.add_argument("--additional", action="store_true", help="只输出同一录音中与首轮不重叠的补测段")
    args = parser.parse_args()
    if args.vocal.stat().st_size % 2:
        parser.error("PCM 数据所含采样不完整")
    print(json.dumps(select(np.fromfile(args.vocal, dtype="<i2"), additional=args.additional)))
