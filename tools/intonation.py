"""从单音 PCM 测量音高随时间的偏差，生成供 Web Audio 使用的稀疏定音点。"""

import numpy as np
from scipy.fft import next_fast_len, rfft
from scipy.signal import find_peaks


def pitch_error(x, hz, rate):
    # 先定位各个实际谱峰，再做对数幅度的三点插值。低音区经常听不到基音，
    # 用多个整数谐波共同估计，避免把最响的泛音当作音名。
    size = next_fast_len(max(len(x)*4, 16384))
    spectrum = np.abs(rfft(x*np.hanning(len(x)), size))
    peaks = find_peaks(spectrum, height=spectrum.max()*.045)[0]
    if not peaks.size or spectrum.max()/len(x) < 1e-5:
        return None
    left, mid, right = np.log(spectrum[peaks + np.arange(-1, 2)[:, None]] + 1e-12)
    offset = (left-right)/(2*(left+right-2*mid))
    relative = (peaks+offset)*rate/(size*hz)
    harmonic = np.maximum(1, np.round(relative))
    cents = 1200*np.log2(relative/harmonic)
    power = spectrum[peaks]**2
    mask = (np.abs(cents) < 90) & (harmonic <= 10)
    # 在敲击噪声、气头或非整数泛音占主导时放弃该窗，不追着杂音移调。
    if np.sum(power[mask]) < .23*np.sum(power):
        return None
    return np.average(cents[mask], weights=power[mask]/harmonic[mask]**.85)


# 短窗测起音，长窗测平均音准。校正慢漂移，保留揉弦、吐音和击弦的局部起伏。
windows = [
    (.002, .047), (.018, .103), (.045, .143), (.093, .225), (.15, .345), (.247, .446),
    (.345, .59), (.44, .67), (.575, .845), (.76, 1.08), (.975, 1.30), (1.205, 1.51),
]
sustained = {'violin', 'cello', 'organ', 'horn', 'trumpet', 'trombone',
             'flute', 'clarinet', 'erhu', 'dizi'}


def tuning_curve(tone, key, hz, x, point, drift, rate):
    end = point/rate
    if tone == 'piano' and key in (50, 54):
        # 两个跨弦组分区以校准后的实际基音为准。
        return [[round(end-.16, 4), 0], [round(end, 4), drift]]
    if point:
        cycle = x[point:]
        body = np.tile(cycle, int(np.ceil(rate/len(cycle))))[:rate]
        bias = pitch_error(body, hz, rate)
        sustain = -bias if bias is not None else drift
    else:
        # 马林巴没有长按循环，衰减到噪声底之前即停止测量。
        end = min(.52, len(x)/rate)
        sustain = 0
    points = []
    continuous = tone in sustained
    for start, stop in windows:
        time = (start+stop)/2
        if time > end-.03:
            break
        if start == .002 and key < 47 and not continuous:
            continue
        if stop-start < 4/hz and not continuous and tone not in ('marimba', 'vibraphone'):
            continue
        if tone == 'piano':
            # 琴槌冲击不参与定音，最低的弦组要跨过几个周期再测。
            if time < .15:
                continue
            if time < .2:
                if hz > 95:
                    continue
                start, stop, time = .022, .194, .11
        if tone == 'box' and start < .045:
            if key != 44 or start == .002:
                continue
            # 最低一组在 70 ms 后由金属敲击声主导，取此前已能分离的基音。
            start, stop, time = .008, .072, .040
        if tone in ('vibraphone', 'marimba') and start == .002:
            start, stop, time = .003, .034, .0185
        offset = pitch_error(x[round(start*rate):round(stop*rate)], hz, rate)
        if offset is None:
            continue
        limit = (53 if continuous else 27) if time < .19 else 32
        points.append((time, np.clip(-offset, -limit, limit)))
    if not points:
        return []
    points.append((end, sustain))
    times, values = np.array(points).T
    smooth = values.copy()
    smooth[1:-1] = .13*values[:-2] + .74*values[1:-1] + .13*values[2:]
    if max(abs(smooth)) < 1.6:
        return []
    # 靠直线插值即可覆盖的测点无需写入，更少的实时参数调度也适合移动浏览器。
    out = []
    for i, (t, v) in enumerate(zip(times, smooth)):
        if 0 < i < len(times)-1:
            estimate = np.interp(t, [out[-1][0], times[i+1]], [out[-1][1], smooth[i+1]])
            if abs(estimate-v) < 1.5:
                continue
        out.append([round(float(t), 4), round(float(v), 2)])
    return out
