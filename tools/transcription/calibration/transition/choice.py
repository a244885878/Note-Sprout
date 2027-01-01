"""在同一前音下比较保持与所有换键选择，学习复测带来的相对变化。"""

import json
import sys

import numpy as np
from scipy.optimize import minimize

from ..logistic import samples

SHARED = 7
CHANNELS = 4
WIDTH = SHARED + 2 * 4 * CHANNELS
PENALTY = 6  # 与同键重起的标准化斜率使用相同正则化。


def objective(theta, x, y, first, group):
    """保持为分数零的隐式选项。各组可有不同数量的换键候选。"""
    scores = x @ theta
    top = np.maximum(0, np.maximum.reduceat(scores, first))
    mass = np.exp(scores - top[group])
    total = np.exp(-top) + np.add.reduceat(mass, first)
    loss = (top + np.log(total)).sum() - y @ scores
    grad = x.T @ (mass / total[group] - y)
    loss += PENALTY * (theta[1:] @ theta[1:]) / 2
    grad[1:] += PENALTY * theta[1:]
    return loss / len(first), grad / len(first)


def estimate(samples, labels, first, group):
    mean = samples.mean(axis=0)
    scale = samples.std(axis=0)
    scale[scale < 1e-6] = 1
    x = np.column_stack((np.ones(len(samples)), (samples - mean) / scale))
    opt = minimize(objective, np.zeros(x.shape[1]), args=(x, labels, first, group),
                   method="L-BFGS-B", jac=True,
                   options={"maxiter": 240, "gtol": 1e-9, "ftol": 1e-14})
    if not opt.success or not np.isfinite(opt.x).all():
        raise ValueError("换键选择未收敛")
    slopes = opt.x[1:] / scale
    return np.r_[opt.x[0] - mean @ slopes, slopes]


def fit(rows):
    if (rows.ndim != 2 or rows.shape[1] != 2 + WIDTH or not len(rows)
            or not np.isfinite(rows).all() or not np.isin(rows[:, :2], [0, 1]).all()
            or rows[0, 0] != 1):
        raise ValueError("换键训练布局、分组或标签错误")
    data = rows.astype(np.float64, copy=False)
    first = np.flatnonzero(data[:, 0])
    group = np.cumsum(data[:, 0].astype(np.int64)) - 1
    y, x = data[:, 1], data[:, 2:]
    if not np.array_equal(np.unique(np.add.reduceat(y, first)), [0, 1]):
        raise ValueError("需要同时有保持和换键，每帧至多选一个键")
    # 保持原有测量的索引顺序。每个键有四个窗，每窗前两列是原有基频。
    original = np.r_[np.arange(SHARED), SHARED + np.flatnonzero(
        np.arange(WIDTH - SHARED) % CHANNELS < 2)]
    baseline = estimate(x[:, original], y, first, group)
    updated = estimate(x, y, first, group)
    updated[np.r_[0, original + 1]] -= baseline
    return updated


if __name__ == "__main__":
    values = samples(sys.stdin.buffer, sys.argv[1:]).reshape(-1, 2 + WIDTH)
    print(json.dumps(fit(values).tolist(), allow_nan=False))
