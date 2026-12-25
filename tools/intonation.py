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


# 音源录音、根音、循环起点（24 kHz 帧号）对应的实测残差补偿，单位为音分。
# 同一录音移调到各键时，击弦和揉弦落在分析窗里的位置不同。以网页 48 kHz、
# 力度 80 实际发声的起音、音身和中段误差，按播放速度映回录音时间，联合
# 拟合整组键的偏差，限制在 ±4.5 音分。更换录音或剪接位置后需重新测量。
residual_times = [.020, .060, .103, .155, .248, .390, .540, .740, .950]
residuals = {
    ('piano', 26, 30656): [-1.3, -1.4, -1.2, -2.7, -3.4, -1.3, -.7, -.3, -.1],
    ('piano', 38, 30339): [-.1, -.2, -.5, -1.5, -2.7, -2, -1, -.3, -.1],
    ('organ', 36, 19000): [-4.5, -3.4, 1.9, 3.3, .7, -.8, .3],
    ('violin', 83, 20857): [2.4, 2.9, 2.4, -.5, -3.8, -4, -2.8, -1.6],
    ('violin', 89, 16418): [-.5, -.9, -1.5, -2.3, -3.2, -2.7, -1.4],
    ('cello', 82, 19679): [1.5, 1.7, .9, -1.6, -4.1, -3.9, -2.4],
    ('cello', 88, 20948): [2.1, 1.6, -1.3, -4.5, -3.9, .9, -.8, -1],
    ('flute', 61, 15476): [1.2, 3.6, .8, -3, -1.7, -1.7, -.4],
    ('horn', 39, 15040): [-.8, -.9, -2.4, -3.3, .7, -.5, 0],
    ('horn', 45, 13563): [-.3, -.4, -.5, -.3, 1.2, 2.1],
    ('box', 44, 19716): [3.9, -4.1, 1.4, 3.2, 1.2, 1.3, 1.4, .9],
    ('vibraphone', 57, 7988): [-1.1, 4.1, .2, -.1, .3],
    ('guzheng', 38, 36751): [-2, -1.2, 1, 2.1, .3, .9, .5, 0, 0],
}


def refine_curve(tone, key, point, curve):
    offsets = residuals.get((tone, key, point))
    if not offsets:
        return curve
    times, values = np.array(curve).T
    # 补偿在长按循环前归零。沿用已有的近邻测点，仅为短促的金属音头加密。
    anchors = residual_times[:len(offsets)] + [times[-1]]
    spacing = .012 if tone == 'box' else .035
    extra = [t for t in anchors if np.min(abs(times-t)) > spacing]
    at = np.sort(np.r_[times, extra])
    adjusted = np.interp(at, times, values) + np.interp(at, anchors, offsets+[0])
    return [[round(float(t), 4), round(float(v), 2)] for t, v in zip(at, adjusted)]


def tuning_curve(tone, key, hz, x, point, drift, rate):
    end = point/rate
    if tone == 'grand':
        # 实录三角琴以音身定音。只在进入长按循环时校正整周期偏差。
        seconds = (len(x)-point)/rate
        loop_hz = round(hz*seconds)/seconds
        correction = round(float(1200*np.log2(hz/loop_hz)), 2)
        return [[round(end-.18, 4), 0], [round(end, 4), correction]]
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
    return refine_curve(tone, key, point, out) if rate == 24000 else out
