"""用同一批候选估计波形带来的重起信息增量，系数只在本折中使用。"""

import json
import sys

import numpy as np

from .logistic import estimate

BASE = 6
WAVE = 26


def fit(rows):
    if (rows.ndim != 2 or rows.shape[1] != 1 + BASE + WAVE or not len(rows)
            or not np.isfinite(rows).all() or not np.isin(rows[:, 0], [0, 1]).all()):
        raise ValueError("重起测量布局、取值或起音标注不完整")
    x, y = rows[:, 1:], rows[:, 0] * 2 - 1
    # 两个模型对原有特征施加相同强度的正则化，沿用候选原来的重起偏好。
    old = estimate(x[:, :BASE], y, BASE)
    updated = estimate(x, y, BASE)
    updated[:BASE + 1] -= old
    return updated


if __name__ == "__main__":
    data = np.frombuffer(sys.stdin.buffer.read(), dtype="<f4").reshape(-1, 1 + BASE + WAVE)
    print(json.dumps(fit(data).tolist(), allow_nan=False))
