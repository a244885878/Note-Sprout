"""学习分离人声的两个首选键发生分歧时，额外测音的相对可信度。"""

import json
import sys

import numpy as np

from ..logistic import estimate, samples

# 键距及两路对这两个键的支持，再加两个键在四个时段内的四路测量。
WIDTH = 5 + 2 * 4 * 4
KEYS = 88


def fit(rows):
    if (rows.ndim != 2 or rows.shape[1] != 1 + WIDTH or not len(rows)
            or not np.isfinite(rows).all() or not np.isin(rows[:, 0], (0, 1)).all()
            or not np.isin(rows[:, 1], np.arange(1, KEYS)).all()
            or np.any(rows[:, 2:] < 0) or np.any(rows[:, 2:] > 1)):
        raise ValueError("测音分歧的标签、距离或支持度无效")
    # 沿用重起和换键实验的斜率正则强度。正例代表本机复测的首选键正确。
    # 所有音程共享距离趋势与声音测量，同时学习各音程的偏差。
    # 训练中未出现的音程整列为零，其额外系数也为零。
    distance = rows[:, 1]
    intervals = distance[:, None] == np.arange(1, KEYS)
    x = np.column_stack([np.log1p(distance), rows[:, 2:], intervals])
    return estimate(x, rows[:, 0] * 2 - 1, 6)


if __name__ == "__main__":
    data = samples(sys.stdin.buffer, sys.argv[1:]).reshape(-1, 1 + WIDTH)
    print(json.dumps(fit(data).tolist(), allow_nan=False))
