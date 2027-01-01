"""用训练组内逐份留出的起音预测，估计帧内形状变化的附加信息。"""

import json
import sys

import numpy as np
from scipy.optimize import minimize
from scipy.special import expit

from ..logistic import estimate, samples
from ..renewal import BASE, WAVE

DETAIL = 4
# 每份录音的首行标志、起音标签、原起音输入、帧内变化。分组标志不参与拟合。
COLUMNS = 2 + BASE + WAVE + DETAIL


def held_logits(features, labels, first):
    """第 i 份的原模型分值不使用第 i 份的任何标签、均值或尺度。"""
    group = first.cumsum()
    if not first[0] or group[-1] < 2:
        raise ValueError("帧内校准至少需要两份训练录音")
    result = np.empty(len(labels), dtype=np.float64)
    for number in range(1, group[-1] + 1):
        held = group == number
        w = estimate(features[~held], labels[~held] * 2 - 1, BASE)
        result[held] = w[0] + features[held] @ w[1:]
    return result


def correction(features, labels, prior):
    # 只拟合四个中心化读数。没有新的自由截距，不会把整体起音率的偏差
    # 当成帧内信息。输出首项仅用于把标准化坐标还原成原始单位。
    mean, sigma = features.mean(axis=0), features.std(axis=0)
    sigma[sigma < 1e-6] = 1
    z = (features - mean) / sigma

    def objective(w):
        logits = prior + z @ w
        loss = np.logaddexp(0, logits).sum() - logits @ labels + BASE * (w @ w) / 2
        grad = z.T @ (expit(logits) - labels) + BASE * w
        return loss / len(labels), grad / len(labels)

    result = minimize(objective, np.zeros(DETAIL), jac=True, method="L-BFGS-B",
                      options={"gtol": 1e-10, "ftol": 1e-14})
    if not result.success or not np.isfinite(result.x).all():
        raise ValueError("帧内变化校准未收敛")
    slopes = result.x / sigma
    return np.r_[-mean @ slopes, slopes]


def fit(rows):
    rows = np.asarray(rows, dtype=np.float64)
    if (rows.ndim != 2 or not len(rows) or rows.shape[1] != COLUMNS
            or not np.isfinite(rows).all() or not np.isin(rows[:, :2], [0, 1]).all()
            or (rows[:, -DETAIL:] < 0).any()):
        raise ValueError("帧内测量、分组或起音标签无效")
    prior = held_logits(rows[:, 2:-DETAIL], rows[:, 1], rows[:, 0].astype(bool))
    return correction(rows[:, -DETAIL:], rows[:, 1], prior)


if __name__ == "__main__":
    data = samples(sys.stdin.buffer, sys.argv[1:]).reshape(-1, COLUMNS)
    print(json.dumps(fit(data).tolist(), allow_nan=False))
