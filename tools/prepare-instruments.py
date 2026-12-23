"""Build the offline instrument bank from FluidR3 GM 3.1 (MIT, see public/FluidR3-LICENSE.txt).

Developer only: python prepare-instruments.py path/to/FluidR3_GM.sf2
Source: https://deb.debian.org/debian/pool/main/f/fluid-soundfont/fluid-soundfont_3.1.orig.tar.gz
Python 3.13, numpy 2.5.5 and scipy 1.18.1. No runtime installation or requests.
"""
import hashlib
import json
from pathlib import Path
import struct
import sys

import numpy as np
from scipy.signal import correlate, resample_poly

sf = Path(sys.argv[1]).read_bytes()
if hashlib.sha256(sf).hexdigest() != "74594e8f4250680adf590507a306655a299935343583256f3b722c48a1bc1cb0":
    raise ValueError("需要 FluidR3 GM 3.1 原始音源文件")

rate = 24000
instruments = dict(piano=148, epiano=118, organ=130, acoustic=125, electric=63, bass=124,
                   violin=47, cello=48, harp=191, flute=42, clarinet=61, saxophone=39,
                   trumpet=102, horn=129, trombone=62, box=157, marimba=91, vibraphone=152)
sustained = {'organ', 'violin', 'cello', 'flute', 'clarinet', 'saxophone', 'trumpet', 'horn', 'trombone'}


def chunk(name, fmt):
    pos = sf.index(name, sf.index(b'pdta'))
    n = struct.unpack_from('<I', sf, pos+4)[0]
    return list(struct.iter_unpack('<'+fmt, sf[pos+8:pos+8+n]))


headers = chunk(b'inst', '20sH')
samples = chunk(b'shdr', '20sIIIIIBbHH')
bags = chunk(b'ibag', 'HH')
generators = chunk(b'igen', 'Hh')
pcm = np.frombuffer(sf, dtype='<i2', offset=sf.index(b'smpl')+8)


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


index = {}
payload = bytearray()
for tone, i in instruments.items():
    rows = index[tone] = []
    seen = set()
    for j in range(headers[i][1], headers[i+1][1]):
        z = dict(generators[bags[j][0]:bags[j+1][0]])
        if 53 not in z or z.get(17, 0) > 0:
            continue
        _, start, end, left, right, sr, pitch, _, _, _ = samples[z[53]]
        key = z.get(58, pitch) - z.get(51, 0)
        if key in seen:
            continue
        seen.add(key)
        if z.get(54):
            end = right
        raw = pcm[start:end]
        if z.get(54) and right-left < .05*sr:
            # 短循环先在原采样率下展开，避免取整一个采样点造成高音跑调。
            raw = np.r_[raw, np.tile(pcm[left:right], int(np.ceil(.32*sr/(right-left))))]
        x = resample_poly(raw.astype(float)/32768, rate, sr)
        # 清掉前导静音，保留拨弦触弦声与管乐气头，避免每次连音重放长起音。
        opening = np.argmax(abs(x) > .035*max(abs(x)))
        x = x[max(0, opening-100):]
        limit = int(rate*(1.55 if tone in ('piano', 'acoustic', 'epiano') else 1.05))
        x = x[:limit].copy()
        hz = tune(x, key)
        # FluidR3 的萨克斯 F4 和 F♯4 有明显的隔周期振幅交替。按测得的
        # 基音周期对称叠加，削弱低八度杂音，保留基音、整数谐波和起音位置。
        if tone == 'saxophone' and key in (65, 66):
            t = np.arange(len(x))
            period = rate / hz
            before = np.interp(t-period, t, x, left=0)
            after = np.interp(t+period, t, x, right=0)
            x = (before + 2*x + after) / 4
        point = 0
        if z.get(54):
            if right-start <= limit*sr/rate and right-left >= sr*.05:
                point = len(x)-round((right-left)*rate/sr)
            else:
                point = loop(x, hz)
        else:
            x[-512:] *= np.linspace(1, 0, 512)
        # 以音头与主体的均方根平衡音区。保留原有强弱起伏与峰值余量。
        level = rms(x[:rate//3])
        if tone in sustained:
            level = max(level, rms(x[rate//8:]), rms(x[point:]))
        x *= min(.95/max(abs(x)), .135/level)
        # 次中音萨克斯在一口气的末端会变低。单独校正循环区，保留原始气头。
        drift = 0
        if tone == 'saxophone':
            body = np.tile(x[point:], int(np.ceil(rate/(len(x)-point))))
            drift = round(float(1200*np.log2(hz/tune(body, key))), 2)
        rows.append([key, hz, len(payload), len(x), point, drift])
        payload.extend(np.rint(x*32767).astype('<i2').tobytes())
        payload.extend(bytes(-len(payload) % 3))
    rows.sort()

# 起始 6 字节为十进制索引长度。按 3 字节对齐，播放时只需解码当前采样的 Base64。
header = json.dumps(index, separators=(',', ':')).encode()
header += b' ' * (-len(header) % 3)
out = Path(__file__).resolve().parents[1] / 'apps/desktop/src/assets/FluidR3.bin'
out.write_bytes(('%06d' % len(header)).encode() + header + payload)
print(sum(map(len, index.values())), 'samples,', out.stat().st_size, 'bytes')
