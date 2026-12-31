"""离线 PCM16 采样包的定音、循环、索引和写入。"""

import json
from pathlib import Path

import numpy as np
from scipy.ndimage import uniform_filter1d
from scipy.signal import butter, correlate, sosfiltfilt

from .intonation import tuning_curve

rate = 24000


def rms(x):
    return np.sqrt(np.mean(x*x))


def band(x, center, width):
    sos = butter(3, [center-width, center+width], 'bandpass', fs=rate, output='sos')
    return sosfiltfilt(sos, x)


def balance_piano(x, key, hz, point):
    # FluidR3 的 E3 和 F3 分别位于两条不同录音的边缘。这里的二次谐波
    # 强于基音，用实测音身的基频修正多谐波估计，再按循环的整周期数定长音。
    cents = {50: -4, 54: -3.25}
    hz = round(hz * 2**(cents[key]/1200), 4)
    seconds = (len(x)-point)/rate
    loop_hz = round(hz*seconds)/seconds
    drift = round(float(1200*np.log2(hz/loop_hz)), 2)
    # 保留琴槌和循环接缝。柔化较突出的四次谐波，令相邻录音的音色更接近。
    weight = np.interp(np.arange(len(x))/rate, [0, .025, .17, .35, .85, 1.18],
                       [0, 1, 1, .85, .55, 0])
    change = (.22 if key == 50 else .13)*band(x, hz, 35)
    change -= (.105 if key == 50 else .13)*band(x, 2*hz, 50)
    if key == 50:
        change -= .45*band(x, 4*hz, 70)
    return x + change*weight, hz, drift


def calm_piano_tail(x, point):
    # 高音区的个别弦组在约一秒处重新变响，踏板会把它放大成第二次击键。
    # 只处理音身之后超过 4 dB 的回升，保留琴槌、小幅拍频和整个循环接缝。
    start, window = round(.26*rate), round(.09*rate)
    if point-start < 2*window:
        return x
    y = x[start:point]
    level = np.sqrt(np.maximum(1e-6, uniform_filter1d(y*y, window)))
    quiet = np.minimum.accumulate(level)
    if np.max(level/quiet) < 10**(4/20):
        return x
    gain = uniform_filter1d(np.minimum(1, quiet/level), round(.035*rate))
    fade = round(.055*rate)
    gain[:fade] = np.linspace(1, gain[fade-1], fade)
    gain[-fade:] = np.linspace(gain[-fade], 1, fade)
    out = x.copy()
    out[start:point] *= gain
    return out


def clean_guzheng_g4(x):
    # 原始 G4 在约 0.2 秒处混入另一根弦的拨弦声。去掉其高频瞬态和
    # 四个偏离 G4 的共振峰，滤波前后渐变，保留本弦的起音和长按接缝。
    t = np.arange(len(x))/rate
    low = sosfiltfilt(butter(8, 1940, fs=rate, output='sos'), x)
    x = x + (low-x)*np.interp(t, [.14, .19, .37, .76], [0, 1, 1, 0])
    bleed = np.interp(t, [.15, .19, .48, .72], [0, 1, 1, 0])
    for center, width in [(445, 22), (882, 46), (1321, 85), (1763, 94)]:
        x -= bleed*band(x, center, width)
    # 二次谐波在 0.1 和 0.28 秒两次盖过基音，平衡两者并约束回升的音量。
    x += band(x, 784, 60)*np.interp(
        t, [.045, .075, .104, .14, .185, .209, .24, .28, .32, .38, .50],
        [0, -.5, -.70, -.66, -.27, -.22, -.66, -.80, -.78, -.43, 0])
    x += band(x, 392, 39)*np.interp(t, [0, .02, .056, .115, .21, .31, .42, .67],
                                    [0, .29, .55, .68, .67, 0, -.28, 0])
    window = round(.025*rate)
    level = np.sqrt(np.maximum(1e-14, uniform_filter1d(x*x, window)))
    ceiling = np.interp(t, [.01, .04, .085, .16, .20, .28, .4, .52, .72, .96],
                        [-12.5, -15, -17.5, -19, -21, -23, -25, -26, -27, -28])
    gain = uniform_filter1d(np.minimum(1, 10**(ceiling/20)/level), window)
    return x * (1 + np.interp(t, [.007, .026, .76, .97], [0, 1, 1, 0])*(gain-1))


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


def add_sample(rows, payload, tone, key, hz, x, point, drift):
    pcm = np.rint(x*32767).astype('<i2')
    tuning = tuning_curve(tone, key, hz, pcm/32768, point, drift, rate)
    rows.append([key, hz, len(payload), len(x), point, tuning])
    payload.extend(pcm.tobytes())
    payload.extend(bytes(-len(payload) % 3))


def save_bank(filename, index, payload):
    # 起始 6 字节为十进制索引长度。按 3 字节对齐，播放时只需解码当前采样的 Base64。
    header = json.dumps(index, separators=(',', ':')).encode()
    header += b' ' * (-len(header) % 3)
    out = Path(__file__).resolve().parents[2] / 'apps/desktop/src/assets' / filename
    out.write_bytes(('%06d' % len(header)).encode() + header + payload)
    print(sum(map(len, index.values())), 'samples,', out.stat().st_size, 'bytes')
