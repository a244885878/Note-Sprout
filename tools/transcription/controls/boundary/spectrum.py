"""独立测量相邻短窗之间的声谱变化。输入仅含 22.05 kHz 单声道人声。"""
import sys

import numpy as np


RATE = 22050
SIZE = 1024
WIDTH = RATE * 40 // 1000


def _bands():
    edges = 700 * np.expm1(np.linspace(0, np.log1p(RATE / 1400), 42))
    freq = np.fft.rfftfreq(SIZE, 1 / RATE)
    ramp = (freq[:, None] - edges[:-1]) / np.diff(edges)
    bank = np.maximum(0, np.minimum(ramp[:, :-1], 1 - ramp[:, 1:]))
    return bank / bank.sum(axis=0)


def _distance(left, right):
    a, b = (np.linalg.norm(q, axis=1) for q in (left, right))
    # 两窗全静音视为相同，只有一窗静音时按正交处理。
    cosine = np.divide((left * right).sum(axis=1), a * b,
                       out=np.zeros_like(a), where=(a * b > 0))
    shape = np.where(a + b == 0, 0., 1 - np.clip(cosine, 0, 1))
    level = np.abs(np.log1p(a) - np.log1p(b))
    flux = np.linalg.norm(np.maximum(0, np.log1p(right) - np.log1p(left)), axis=1)
    return np.column_stack((shape, level, flux))


def measure(pcm):
    if pcm.ndim != 1 or pcm.dtype != np.dtype("<i2") or not 662 <= len(pcm) <= 360 * RATE:
        raise ValueError("无效的分轨输入")
    bank = _bands()
    hann = np.hanning(WIDTH) / 32768
    frames = (len(pcm) * 100 + RATE - 1) // RATE
    # 窗中心相隔 40 ms。相隔四帧的同一窗口只计算一次，首尾补零。
    padded = np.pad(pcm, WIDTH)
    mel = np.empty((frames + 4, bank.shape[1]))
    for j in range(0, len(mel), 256):
        block = mel[j:j + 256]
        at = np.rint(np.arange(j, j + len(block)) * RATE / 100).astype(np.int64)
        x = padded[at[:, None] + np.arange(WIDTH)]
        block[:] = np.abs(np.fft.rfft(x * hann, SIZE)) @ bank
    return _distance(mel[:-4], mel[4:])


if __name__ == "__main__":
    try:
        raw = sys.stdin.buffer.read(360 * RATE * 2 + 1)
        values = measure(np.frombuffer(raw, dtype="<i2"))
        sys.stdout.buffer.write(values.astype("<f8").tobytes())
    except (OSError, ValueError):
        sys.exit("请检查分轨单声道 PCM 的长度与格式。")
