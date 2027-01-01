"""从训练录音中同帧发声的参照键和基线键估计对数密度比。"""

import json
import sys

import numpy as np

from .logistic import estimate


def fit(pairs, pooled=False):
    if (pairs.ndim != 3 or pairs.shape[1:] != (2, 4) or not len(pairs)
            or not np.isfinite(pairs).all() or pairs.min() < 0 or pairs.max() > 1):
        raise ValueError("训练对为空、布局错误或测量值越界")
    # 每一帧贡献一正一负。双方一致时也保留，防止少量错键被当成全部分布。
    x = pairs.reshape(-1, 4).astype(np.float64)
    if pooled:
        x = x.mean(axis=1, keepdims=True)
    labels = np.tile([1., -1.], len(pairs))
    # 截距和均值不改变键间差。平均对照先求均值，等价于四项共享系数。
    weights = estimate(x, labels, x.shape[1])[1:]
    return np.repeat(weights / 4, 4) if pooled else weights


if __name__ == "__main__":
    rows = np.frombuffer(sys.stdin.buffer.read(), dtype="<f4").reshape(-1, 2, 4)
    print(json.dumps({"separate": fit(rows).tolist(), "pooled": fit(rows, True).tolist()},
                     allow_nan=False))
