"""非音乐测试脉冲。生成 120 个彼此独立的发声单元，验证分轨前后的误差。"""
from argparse import ArgumentParser
from itertools import product
import json
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

RATE = 22050
RESONANCES = (
    (755, 1160, 2700, 3690),
    (280, 2170, 3000, 3580),
    (375, 910, 2440, 3680),
    (513, 1770, 2570, 3510),
)


def partials(pitch, color):
    hz = 440 * 2 ** ((pitch - 69) / 12)
    phase = np.cumsum(hz) * 2 * np.pi / RATE
    numbers = np.arange(1, min(55, round(9300 / hz.max())))
    frequencies = hz[:, None] * numbers
    weights = np.full_like(frequencies, .02)
    for i, resonance in enumerate(RESONANCES[color]):
        weights += (1., .7, .48, .2)[i] * np.exp(-.5 * ((frequencies - resonance) / (70 + i * 55)) ** 2)
    samples = np.sum(np.sin(phase[:, None] * numbers) * weights / numbers ** 1.1, axis=1)
    return samples / np.std(samples)


def generate():
    rng = np.random.default_rng(711401)
    kinds = ["level", "legato", "vibrato", "repeat", "connected"]
    rows = list(product([0, 1], [80, 120, 180, 260], [49, 60, 71], kinds))
    rng.shuffle(rows)
    dry = np.zeros(len(rows) * RATE)
    notes, windows = [], []
    for i, (color, span, key, kind) in enumerate(rows):
        edge = i * 1000
        onset = edge + int(rng.integers(122, 312))
        middle, end = onset + span, onset + 2 * span
        change = {"legato": 1, "connected": 4}.get(kind, 0) * (1 if color else -1)
        double = kind in {"legato", "connected", "repeat"}
        lo, hi = round(onset * RATE / 1000), round(end * RATE / 1000)
        t = np.arange(lo, hi) / RATE - onset / 1000
        mid = span / 1000
        pitch = key + .025 * np.sin(2 * np.pi * 7 * t)
        if kind == "vibrato":
            pitch += .67 * np.sin(2 * np.pi * 6 * t)
        if change:
            pitch += change * np.clip((t - mid) / .012 + .5, 0, 1)
        voice = partials(pitch, color)
        if double:
            blend = np.clip((t - mid) / .009 + .5, 0, 1)
            voice = (1 - blend) * voice + blend * partials(pitch, color + 2)
        envelope = np.minimum(np.clip(t / .012, 0, 1), np.clip((2 * mid - t) / .012, 0, 1))
        if kind == "level":
            envelope *= 1 - .74 * np.exp(-((t - mid) / .022) ** 2)
        if kind == "repeat":
            envelope *= np.clip((abs(t - mid + .010) - .010) / .008, 0, 1)
        gain = .085 if color else .06
        dry[lo:hi] = gain * envelope * (voice + .015 * rng.normal(size=len(voice)))
        if double:
            notes.append([onset, middle - (20 if kind == "repeat" else 0), key])
            notes.append([middle, end, key + change])
        else:
            notes.append([onset, end, key])
        windows.append(dict(kind=kind, start=edge, end=edge + 1000, span=span, reg=key))

    t = np.arange(len(dry)) / RATE
    interference = (
        .017 * np.sin(2 * np.pi * 126.75 * t) + .012 * np.sin(2 * np.pi * 881.45 * t + .3)
        + rng.normal(size=t.size) * .004
    )
    audio = resample_poly((dry + interference).astype("float32"), 2, 1)
    if np.max(abs(audio)) >= 1 or np.max(abs(dry)) >= 1:
        raise ValueError("测试信号发生削波")
    stereo = np.column_stack((audio, audio))
    return (np.round(dry * 32768).astype("<i2"), stereo,
            dict(reference=notes, sections=windows))


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="新建一个本机临时目录")
    args = parser.parse_args()
    source, mixture, trial = generate()
    args.output.mkdir(mode=0o700, exist_ok=False)
    source.tofile(args.output / "dry.pcm")
    sf.write(args.output / "control.wav", mixture, RATE * 2, subtype="PCM_16")
    (args.output / "reference.json").write_text(json.dumps(trial), encoding="utf-8")
