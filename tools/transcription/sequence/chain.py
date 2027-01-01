"""带休止、同键再起与三帧存储下限的线性链。只在离线训练时使用。"""

import numpy as np
from numba import njit


@njit(cache=True)
def partition(potential, transitions, begins):
    """分段计算 log Z 和对数势的梯度。每帧对 88 键线性扫描。"""
    n, keys, _ = potential.shape
    change, repeat = transitions
    # 每个键分别保存刚起音、第二帧、达到存储下限三种状态。
    forward = np.zeros((n, keys, 3))
    rest = np.empty(n)
    scales = np.empty(n)
    total = 0.0
    for t in range(n):
        if begins[t]:
            # 左边可能被选窗或争议区截断。首帧允许静音和任意已开始的键。
            rest[t] = 1.0
            for k in range(keys):
                forward[t, k, 2] = potential[t, k, 0]
        else:
            ended = 0.0
            for k in range(keys):
                ended += forward[t - 1, k, 2] * potential[t, k, 2]
            rest[t] = rest[t - 1] + ended
            for k in range(keys):
                previous = forward[t - 1, k, 2]
                same = previous * potential[t, k, 2]
                incoming = rest[t - 1] + change * (ended - same) + repeat * same
                voice = potential[t, k, 0]
                forward[t, k, 0] = voice * potential[t, k, 1] * incoming
                forward[t, k, 1] = voice * forward[t - 1, k, 0]
                forward[t, k, 2] = voice * (forward[t - 1, k, 1] + previous)
        scale = rest[t] + forward[t].sum()
        if not np.isfinite(scale) or scale <= 0.0:
            raise ValueError("无效的归一化系数")
        scales[t] = scale
        rest[t] /= scale
        for k in range(keys):
            for j in range(3):
                forward[t, k, j] /= scale
        total += np.log(scale)

    gradient = np.zeros_like(forward)
    counts = np.zeros(2)
    back = np.ones((keys, 3))
    silent = 1.0
    for t in range(n - 1, -1, -1):
        # 右边同样可能被截断。不能强迫模型在窗尾提前收声。
        if t == n - 1 or begins[t + 1]:
            back.fill(1.0)
            silent = 1.0
        starts = 0.0
        for k in range(keys):
            for j in range(3):
                gradient[t, k, 0] += forward[t, k, j] * back[k, j]
            gradient[t, k, 1] = forward[t, k, 0] * back[k, 0]
            starts += potential[t, k, 0] * potential[t, k, 1] * back[k, 0]
        if begins[t]:
            continue
        for k in range(keys):
            voice, attack, release = potential[t, k]
            same = voice * attack * back[k, 0]
            switch = change * (starts - same)
            again = repeat * same
            stopped = release * (silent + switch + again) / scales[t]
            gradient[t, k, 2] = forward[t - 1, k, 2] * stopped
            mass = forward[t - 1, k, 2] * release / scales[t]
            counts[0] += mass * switch
            counts[1] += mass * again
            back[k, 0] = voice * back[k, 1] / scales[t]
            back[k, 1] = voice * back[k, 2] / scales[t]
            back[k, 2] = back[k, 1] + stopped
        silent = (silent + starts) / scales[t]
    return total, gradient, counts
