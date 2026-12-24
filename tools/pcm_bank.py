"""离线 PCM16 采样包的定音、循环、索引和写入。"""

import json
from pathlib import Path

import numpy as np
from scipy.signal import correlate

rate = 24000


def rms(x):
    return np.sqrt(np.mean(x*x))


def tune(x, key):
    # 用实际谐波峰测根音。低音区二、三次谐波经常比基音更清晰。
    y = x[rate//20:rate//2]
    spectrum = abs(np.fft.rfft(y*np.hanning(len(y)), 131072))
    root = 440 * 2 ** ((key-69)/12)
    offsets = np.arange(-48, 49, .5)
    bins = root * 2 ** (offsets/1200) * 131072 / rate
    scores = sum(np.interp(bins*i, np.arange(len(spectrum)), spectrum, right=0) / i**.5
                 for i in range(1, 8))
    return round(float(root*2**(offsets[scores.argmax()]/1200)), 4)


def loop(x, hz):
    # 为截短的录音寻找相位和音量相近的两个窗口，交叉淡化后回到前窗末端。
    end = len(x)
    size = min(end//5, max(720, round(3*rate/hz)))
    a = end//2
    b = end-size-max(size, end//6)
    y = x[a:b+size]
    power = np.r_[0, np.cumsum(y*y)]
    tail = x[-size:]
    cost = power[size:] - power[:-size] - 2*correlate(y, tail, mode='valid')
    start = a + int(np.argmin(cost))
    fade = np.sin(np.linspace(0, np.pi/2, size))**2
    tail += (x[start:start+size] - tail)*fade
    return start+size


def add_sample(rows, payload, key, hz, x, point, drift):
    rows.append([key, hz, len(payload), len(x), point, drift])
    payload.extend(np.rint(x*32767).astype('<i2').tobytes())
    payload.extend(bytes(-len(payload) % 3))


def save_bank(filename, index, payload):
    # 起始 6 字节为十进制索引长度。按 3 字节对齐，播放时只需解码当前采样的 Base64。
    header = json.dumps(index, separators=(',', ':')).encode()
    header += b' ' * (-len(header) % 3)
    out = Path(__file__).resolve().parents[1] / 'apps/desktop/src/assets' / filename
    out.write_bytes(('%06d' % len(header)).encode() + header + payload)
    print(sum(map(len, index.values())), 'samples,', out.stat().st_size, 'bytes')
