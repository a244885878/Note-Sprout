"""开发用  python -B tools/prepare-grand.py <SalamanderGrandPiano/Samples>

来源、版本和署名见 apps/desktop/public/Grand-LICENSE.txt。只读单音 FLAC。
Python 3.13, SoundFile 0.14.0, numpy 2.5.5, scipy 1.18.1.
"""
import hashlib
from pathlib import Path
import sys

import numpy as np
from scipy.signal import butter, lfilter, resample_poly, sosfiltfilt
import soundfile as sf

from intonation import pitch_error
from pcm_bank import add_sample, loop, rate, rms, save_bank

# 每小三度一个实录音区。双麦等量相加会让某些弦的基音相消。
# 以三档力度一起测得的基音、泛音比例及波峰确定混合比例和对齐量。
# MIDI、左麦占比、右麦延迟（24 kHz 帧）、全通节数、拐点相对基频的倍数。
zones = [
    (39, .6, 21, 1, 1.5), (42, .6, 5, 3, 1.25), (45, .6, 6, 0, 1),
    (48, .7, -20, 0, 1), (51, .4, 28, 0, 1), (54, .1, 0, 1, 1.25),
    (57, .82, 28, 5, 1.25), (60, .5, -15, 2, 1.5), (63, .8, -19, 0, 1),
    (66, .8, 14, 3, 1), (69, .7, 14, 1, 1.5), (72, .8, -3, 2, .55),
    (75, .5, 1, 1, .55), (78, .1, 0, 0, 1),
]
layers = {'gentle': 5, 'normal': 8, 'firm': 11}


def path(key, velocity):
    pitch = ('C', 'D#', 'F#', 'A')[key % 12 // 3]
    return Path(sys.argv[1]) / f'{pitch}{key//12-1}v{velocity}.flac'


def prepare(zone, velocity):
    key, weight, delay, count, multiple = zone
    data, sr = sf.read(path(key, velocity), frames=96000)
    y = resample_poly(data, rate, sr, axis=0)
    x = weight*y[:, 0] + (1-weight)*np.roll(y[:, 1], delay)
    x = sosfiltfilt(butter(2, 55, 'highpass', fs=rate, output='sos'), x)
    # 给每档琴槌保留相同的前导，删除力度层本身的静音差。
    first = max(0, np.argmax(abs(x) > .05*np.max(abs(x))) - round(.003*rate))
    x = x[first:first+round(1.75*rate)].copy()
    x[:48] *= np.sin(np.linspace(0, np.pi/2, 48))**2
    root = 440*2**((key-69)/12)
    hz = round(root*2**(pitch_error(x[960:9600], root, rate)/1200), 4)

    # 收敛近场录音偏突出的中频，保留击弦瞬态和不同力度本身的音色差。
    t = np.arange(len(x))/rate
    if key <= 66:
        trim = {54: .32, 57: .20, 60: .12, 63: .29}.get(key, .16)
        x -= trim*sosfiltfilt(butter(2, [1.59*hz, 1450], 'bandpass', fs=rate, output='sos'), x)
    high = sosfiltfilt(butter(2, 1550, 'highpass', fs=rate, output='sos'), x)
    level = 20*np.log10(rms(high[:3600])/rms(x[:3600]))
    tilt = 10**(np.clip(-16-level, -4, 5)/20)
    x += high*(tilt-1+1.35*np.exp(-t/.022))

    # 在采样制作时用全通滤波把过度重合的波峰稍微错开。幅频响应不变，
    # 播放时不用额外的压缩器或第二个音源，也不会多触发一次琴槌。
    tangent = np.tan(np.pi*multiple*root/rate)
    c = (tangent-1)/(tangent+1)
    for _ in range(count):
        x = lfilter([c, 1], [1, c], x)
    # 按宽窗平衡各弦组的衰减，保留窗内自然拍频。
    centers = np.array([.056, .16, .30, .5, .8, 1.1, 1.4, 1.65])
    actual = np.array([rms(x[abs(t-a) < max(.05, a*.18)]) for a in centers])
    target = actual[0]*10**(np.array([0, -1.1, -2.6, -4.2, -6.8, -9, -11.5, -13])/20)
    x *= np.interp(t, centers, np.clip(target/actual, .53, 5.5))**.82
    x *= min(.133/rms(x[480:3360]), .89/np.max(abs(x)))
    return x, hz, loop(x, hz)


digest = hashlib.sha256()
for key, *_ in zones:
    for velocity in layers.values():
        digest.update(path(key, velocity).read_bytes())
if digest.hexdigest() != 'b71f909ec7f116963623a92db0eff097aaca0ab1bb94a52c2e6f8aabca0d2c69':
    raise ValueError('请核对 Salamander Grand Piano v3 单音来源和版本')

index = {}
payload = bytearray()
for name, velocity in layers.items():
    rows = []
    for zone in zones:
        x, hz, point = prepare(zone, velocity)
        add_sample(rows, payload, 'grand', zone[0], hz, x, point, 0)
    index[name] = rows
save_bank('Grand.bin', index, payload)
