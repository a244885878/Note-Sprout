"""开发用  python -B tools/prepare-grand.py <VSCO-2-CE/Keys/Upright Piano>

读取 33 个独立琴键的原始 WAV 和项目内的 FluidR3.bin，来源与许可见 Grand-LICENSE.txt。
Python 3.13, SoundFile 0.14.0, NumPy 2.3.5, SciPy 1.16.3.
"""
import hashlib
from pathlib import Path
import sys

import numpy as np
from scipy.signal import butter, correlate, resample_poly, sosfiltfilt
import soundfile as sf

from samples.intonation import pitch_error, tuning_curve
from samples.pcm_bank import rate, rms, save_bank
from samples.piano_attack import mix_attack, piano_keys

keys = range(41, 82, 4)
layers = {'gentle': 1, 'normal': 2, 'firm': 3}
# 仅调整两只麦克风相消的键。用低音区互相关和合成单声道的基音
# 强度复核，记录三个力度下右声道应延后的样本数（24 kHz）。
delays = {57: (19, 15, -49), 61: (0, 0, 29), 81: (11, 10, 11)}


def path(key, velocity):
    return Path(sys.argv[1]) / f'Player_dyn{velocity}_rr1_{(key-21)//2:03d}.wav'


def stereo_loop(x, hz):
    # 两声道共用循环点和交叉淡化，避免长音的声像在接缝处漂移。
    end = len(x)
    size = max(1440, round(5*rate/hz))
    a = int(end*.59)
    b = end-size-max(size, end//5)
    section = x[a:b+size]
    power = np.r_[0, np.cumsum(np.sum(section*section, axis=1))]
    tail = x[-size:]
    cross = sum(correlate(section[:, c], tail[:, c], mode='valid') for c in range(2))
    cost = power[size:] - power[:-size] - 2*cross
    start = a + int(np.argmin(cost))
    fade = np.sin(np.linspace(0, np.pi/2, size))**2
    tail += (x[start:start+size]-tail)*fade[:, None]
    return start+size


def prepare(key, velocity):
    data, sr = sf.read(path(key, velocity), frames=124000)
    assert sr == 44100 and data.shape[1] == 2
    x = resample_poly(data, rate, sr, axis=0)
    first = max(0, np.argmax(abs(x).max(axis=1) > .042*abs(x).max()) - round(.006*rate))
    x = x[first:first+round(rate*1.9)].copy()
    root = 440*2**((key-69)/12)
    x = sosfiltfilt(butter(2, min(65, root*.49), 'highpass', fs=rate, output='sos'), x, axis=0)
    x /= np.sqrt(np.mean(x[480:6000]**2, axis=0))**.85
    if key in delays:
        shift = delays[key][velocity-1]
        if shift > 0:
            x[shift:, 1] = x[:-shift, 1]
            x[:shift, 1] = 0
        elif shift < 0:
            x[:shift, 1] = x[-shift:, 1]
            x[shift:, 1] = 0

    # 保留各键的琴槌、自然衰减和拍频，限制左右差异，单声道也能听清旋律。
    mid = x.mean(axis=1)
    side = (x[:, 0]-x[:, 1])*.5
    hz = round(root*2**(pitch_error(mid[960:9600], root, rate)/1200), 4)
    width = np.clip(.207*rms(mid[:7000])/rms(side[:7000]), .08, .9)
    x = np.stack([mid+width*side, mid-width*side], axis=1)
    x[:65] *= np.sin(np.linspace(0, np.pi/2, 65))[:, None]**2
    x *= min(.133/rms(x[480:3360].mean(axis=1)), .919/np.max(abs(x)))
    return x, hz, stereo_loop(x, hz)


digest = hashlib.sha256()
for velocity in layers.values():
    for key in keys:
        digest.update(path(key, velocity).read_bytes())
if digest.hexdigest() != '555ef4bdfd140908e65069f20121f140f55b98efe574d9e4f5655f20f5fb9ee4':
    raise ValueError('请核对 VSCO 2 CE Upright Piano 单音来源和版本')

index = {}
payload = bytearray()
attacks = piano_keys()
presence = {'gentle': -15, 'normal': -11.4, 'firm': -10}
for name, velocity in layers.items():
    rows = []
    for key in keys:
        x, hz, point = prepare(key, velocity)
        tuning = tuning_curve('grand', key, hz, x.mean(axis=1), point, 0, rate)
        rows.append([key, hz, len(payload), len(x), point, tuning, 2])
        pcm = np.rint(x*32767).astype('<i2')
        voiced = mix_attack(pcm, key, hz, point, attacks, presence[name])
        payload.extend(voiced.T.tobytes())
        payload.extend(bytes(-len(payload) % 3))
    index[name] = rows
save_bank('Grand.bin', index, payload)
