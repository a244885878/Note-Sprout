"""仅开发时运行  python -B tools/prepare-folk.py <采样目录>

来源和文件名见 apps/desktop/public/Folk-LICENSE.txt。仅截取单音。
Python 3.13, SoundFile 0.14.0 (libsndfile 1.2.2), numpy 2.5.5, scipy 1.18.1.
"""
import hashlib
from pathlib import Path
import sys

import numpy as np
from scipy.signal import butter, resample_poly, sosfiltfilt
import soundfile as sf

from samples.pcm_bank import add_sample, clean_guzheng_g4, loop, rate, rms, save_bank, tune

source = Path(sys.argv[1])
index = {}
payload = bytearray()


def read(path, seconds):
    with sf.SoundFile(path) as handle:
        sr = handle.samplerate
        x = handle.read(round(seconds*sr), always_2d=True).mean(axis=1)
    return resample_poly(x, rate, sr)


def store(tone, key, samples, start, end):
    x = samples[round(start*rate):round(end*rate)].copy()
    # 去掉低频底噪。吹、拉乐器保留气头和擦弦的变化，淡入避免截取点跳变。
    sustain = tone != 'guzheng'
    x = sosfiltfilt(butter(2, 105 if sustain else 42, 'highpass', fs=rate, output='sos'), x)
    fade = round(rate * (.012 if sustain else .003))
    x[:fade] *= np.sin(np.linspace(0, np.pi/2, fade))**2
    hz = tune(x, key)
    if not sustain:
        # 长弦刚拨响时高于后半段的平均音高。按头 200 ms 的实测偏差补偿，
        # 留住张力自然回落的过程，不改变尾部循环的定音。
        cents = {38: 17, 41: 7, 43: 9, 48: 9, 50: 12, 53: 6, 60: 5, 62: 6, 74: 9}
        hz = round(hz * 2**(cents.get(key, 0)/1200), 4)
    point = loop(x, hz)
    # 低音弦张力回落、运弓和气息变化都会产生自然的音高漂移。只校准均值，
    # 释放时不重放音头，长按循环区与起音区分别定音。
    body = np.tile(x[point:], int(np.ceil(rate/(len(x)-point))))
    drift = round(float(1200*np.log2(hz/tune(body, key))), 2)
    level = rms(x[:rate//3])
    if sustain:
        level = max(level, rms(x[rate//8:]), rms(x[point:]))
    # 避免少数拨弦的指甲瞬态耗尽与分轨伴奏相加所需的余量。
    limit = .9 if sustain else .56
    x *= min(limit/max(abs(x)), .135/level)
    if tone == 'guzheng' and key == 67:
        x = clean_guzheng_g4(np.rint(x*32767)/32767)
    add_sample(index.setdefault(tone, []), payload, tone, key, hz, x, point, drift)


# 文件名沿用上游，实际音高按录音测量。先去掉各音不同长度的空白与弱擦弦。
bowed = [
    (62, 'd5', 1, 18), (63, 'eb5', 1, 35), (64, 'e5', 1, 11), (65, 'f5', 2, 15),
    (67, 'g5', 1, 30), (69, 'a5', 2, 196), (70, 'bb5', 2, 176), (71, 'b5', 1, 95),
    (72, 'c6', 2, 103), (73, 'db6', 1, 245), (75, 'eb6', 2, 107), (77, 'f6', 1, 176),
    (79, 'g6', 1, 381), (81, 'a6', 2, 22),
]
checksum = hashlib.sha256()
for key, label, take, ms in bowed:
    file = source / f'erhu_{label}_sus_rr{take}.wav'
    checksum.update(file.read_bytes())
    # G5 的第一段弓毛声有低次谐振，循环落在后一段稳定的弓身。
    store('erhu', key, read(file, 1.5), ms/1000, 1.401 if key == 79 else 1.23)
if checksum.hexdigest() != 'c2fdb7ac698e1ac4fce4a67f0e2440eb1332a3d98d020474880c4506b6bf6048':
    raise ValueError('请检查二胡单音文件版本')

# 取单次拨弦，避开刮奏、按弦转音和再次触弦。
file = source / 'zheng.mp3'
if hashlib.sha256(file.read_bytes()).hexdigest() != '5cc564e192e7372fc11858db32e73fd7054a8791e57464863786c8b7dcc23374':
    raise ValueError('请检查古筝采样文件版本')
strings = read(file, 132)
for key, start, duration in [
    (38, 129.099, 1.85), (41, 117.216, 1.85), (43, 110.465, 1.2), (45, 104.016, 1.65),
    (48, 96.246, 1.62), (50, 89.434, 1.56), (53, 80.896, 1.53), (55, 74.508, 1.55),
    (57, 59.213, 1.51), (60, 43.993, 1.43), (62, 38.203, 1.31), (65, 29.972, 1.08),
    (67, 21.917, 1.25), (72, 17.235, .96), (74, 11.965, .78),
]:
    store('guzheng', key, strings, start, start+duration)

# 高音起吹时常有一段低八度过渡。按每个音的稳态起点取气声与笛膜振动，
# 留给演奏引擎的吹奏包络控制吐音，防止快速触键时反复吹出低音。
checksum = hashlib.sha256()
for key, start in [
    (67, .388), (69, 2.117), (71, .908), (72, 2.319), (74, 3.440),
    (76, .177), (77, .170), (79, 2.960), (81, 4.087), (83, 4.108),
    (84, 6.338), (86, 4.388), (88, 6.341), (91, 7.501),
]:
    file = source / f'flute{key}.mp3'
    checksum.update(file.read_bytes())
    store('dizi', key, read(file, 9), start, start+.96)
if checksum.hexdigest() != 'c29683e893c066037d7b66b1accfb80639f544fdf48442249bc53f80b74b996d':
    raise ValueError('请检查竹笛单音文件版本')

save_bank('Folk.bin', index, payload)
