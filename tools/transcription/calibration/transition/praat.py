"""把本机 Praat 两个独立时钟上的测音对齐到人声帧，不外推边缘。"""

import sys

import numpy as np

from study.independent_pitch import tracks


def align(track, centers):
    if (track.ndim != 2 or track.shape[1] != 3 or not len(track)
            or not np.isfinite(track).all() or not np.isfinite(centers).all()
            or not np.allclose(np.diff(track[:, 0]), 5, rtol=0, atol=1e-6)
            or np.any((track[:, 1] < 0) | (track[:, 1] > 108))
            or np.any((track[:, 2] < 0) | (track[:, 2] > 1))):
        raise ValueError("本机基频的时间、音高或强度无效")
    start = track[0, 0]
    index = np.floor((centers - start) / 5 + .5).astype(np.int64)
    closest = track[index.clip(0, len(track) - 1)]
    active = (centers >= start - 2.5) & (centers <= track[-1, 0] + 2.5) & (closest[:, 1] > 0)
    return np.where(active[:, None], closest[:, 1:], 0).astype("<f4")


def read(pcm):
    centers = 10 * np.arange((len(pcm) * 100 + 22049) // 22050) + 5
    return np.column_stack([align(lane, centers) for lane in tracks(pcm)])

def measure(stream, length):
    if not 662 <= length <= 360 * 22050:
        raise ValueError("录音长度无效")
    block = stream.read(length * 2)
    if len(block) != length * 2:
        raise ValueError("人声输入已截断")
    return read(np.frombuffer(block, dtype="<i2"))


if __name__ == "__main__":
    if len(sys.argv) != 2 or not sys.argv[1].isdecimal():
        sys.exit("需要有效的采样数")
    try:
        rows = measure(sys.stdin.buffer, int(sys.argv[1]))
        sys.stdout.buffer.write(rows.astype("<f4").tobytes())
    except (ImportError, ValueError, RuntimeError, OSError):
        sys.exit("本机基频测量失败，请核对录音和 Praat 依赖。")
