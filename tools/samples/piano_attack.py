"""把自由弹奏钢琴的击弦细节预混进立式钢琴单音。浏览器仍只播放一个声源。"""

import hashlib
import json
from pathlib import Path

import numpy as np
from scipy.interpolate import CubicSpline
from scipy.signal import butter, sosfiltfilt

from .pcm_bank import rate, rms


def piano_keys():
    data = (Path(__file__).resolve().parents[2] / 'apps/desktop/src/assets/FluidR3.bin').read_bytes()
    if hashlib.sha256(data).hexdigest() != '2b5d38b9cfc963d0775a79b35c6a0125124ef912cf37b08d456bddf627fc7123':
        raise ValueError('请核对 FluidR3 单音版本，并重新检查琴槌响度')
    start = 6 + int(data[:6])
    rows = json.loads(data[6:start])['piano']
    return {
        key: (hz, np.frombuffer(data, '<i2', min(int(rate*1.09), (loop or size)-200),
                               start+offset).astype(float) / 32768)
        for key, hz, offset, size, loop, _ in rows
    }


def onset(x):
    return np.flatnonzero(np.abs(x[:1200]).reshape(1200, -1).max(axis=1) > .019)[0]


def band(x, low, high):
    return sosfiltfilt(butter(3, [low, high], 'bandpass', fs=rate, output='sos'), x, axis=0)


def mix_attack(pcm, key, hz, loop, keys, presence_db):
    x = pcm / 32768
    # 对齐实测基频和落槌时刻，只补中高频。起音前与长按循环区都没有第二层声音。
    unit, sample = keys[min(keys, key=lambda k: abs(k-key))]
    frames = np.arange(len(x))
    position = (frames-onset(x)) * hz/unit + onset(sample)
    if position[loop] < len(sample):
        raise ValueError('击弦声进入延音循环')
    wave = CubicSpline(np.arange(len(sample)), sample, extrapolate=False)(position)
    fade_in = np.sin(.5*np.pi*np.clip(position/(.003*rate), 0, 1))**2
    fade_out = np.sin(.5*np.pi*np.clip((len(sample)-position)/(.45*rate), 0, 1))**2
    tail = np.interp(frames/rate, [0, .018, .08, .24, .46, .8], [.63, 1, .9, .8, .8, .42])
    hammer = band(np.nan_to_num(wave), max(820, hz*2.47), 7200) * fade_in * fade_out * tail

    # 先扣除原录音已有的亮度。每个力度层保留不同的击弦比例，防止弱音也像重击。
    def presence(a):
        return rms(band(a, 1450, 5200)[200:4050])

    target = rms(x[400:4000]) * 10**(presence_db/20)
    gain = np.sqrt(max(0, target**2-presence(x)**2)) / max(1e-8, presence(hammer))
    gain = min(gain, 1.2, .185/(np.max(abs(hammer))+1e-8))
    result = x + gain * hammer[:, None]
    # 与播放器用同一个 20–140 ms 音身窗口，避免更换音色改变原谱的轻重。
    restore = rms(x[480:3360].mean(axis=1)) / rms(result[480:3360].mean(axis=1))
    result *= min(restore, .935/np.max(abs(result)))
    return np.rint(result*32768).astype('<i2')
