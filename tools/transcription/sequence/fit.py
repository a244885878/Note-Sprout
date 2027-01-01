"""仅用离线、已授权的训练录音。输出含参数和测量布局，不写入录音或标注。"""

import argparse
import json
import os
from pathlib import Path

import numpy as np
from scipy.optimize import minimize

from .chain import partition


def load(paths):
    if len({p.resolve() for p in paths}) != len(paths) or not paths:
        raise ValueError("需要互不重复的训练录音")
    matrices = []
    source = None
    for path in paths:
        if path.stat().st_size % 4:
            raise ValueError("样本字节数不完整")
        values = np.fromfile(path, dtype="<f4")
        header = tuple(values[:5])
        if header == (1, 10, 88, 41, 16):
            mode = "vocal"
        elif header == (1, 10, 88, 81, 32):
            mode = "paired"
        else:
            raise ValueError("训练特征版本或布局不符")
        if source is not None and source != mode:
            raise ValueError("不能混用不同的输入组合")
        source = mode
        shared, pitch = int(header[3]), int(header[4])
        batch = values[5:].reshape(-1, 3 + shared + 88 * pitch)
        if not len(batch) or batch[0, 0] != 1 or not np.isfinite(batch).all():
            raise ValueError("训练数据为空、缺少起点或含无效值")
        features = batch[:, 3:]
        if not np.all(features[:, 0] == 1) or features.min() < 0 or features.max() > 1:
            raise ValueError("测量值或偏置列超出范围")
        matrices.append(batch)
    data = np.concatenate(matrices)
    return source, data[:, :3], data[:, 3:3 + shared], data[:, 3 + shared:].reshape(len(data), 88, pitch)


def targets(rows):
    if rows.ndim != 2 or rows.shape[1] != 3 or not len(rows) or rows[0, 0] != 1:
        raise ValueError("标注缺少区间起点")
    starts, midi, attacks = rows.T
    if not (np.isin(starts, [0, 1]).all() and np.isin(attacks, [0, 1]).all()
            and np.isin(midi, [0, *range(21, 109)]).all()):
        raise ValueError("无效的标注")
    starts = starts.astype(bool)
    attacks = attacks.astype(bool)
    key = midi.astype(np.int32) - 21
    active = key >= 0
    prev = np.roll(key, 1)
    ends = ~starts & (prev >= 0) & (attacks | ~active)
    if (np.any(attacks & (starts | ~active))
            or np.any(~starts & active & (key != prev) & ~attacks)):
        raise ValueError("起音与键位不一致")
    age = 0
    for i in range(len(rows)):
        if ends[i] and age < 3:
            raise ValueError("区间内完整音符短于 30 ms")
        if starts[i]:
            age = 3
        elif attacks[i]:
            age = 1
        else:
            age += 1
    y = np.zeros((len(key), 88, 3))
    y[active, key[active], 0] = 1
    y[attacks, key[attacks], 1] = 1
    y[ends, prev[ends], 2] = 1
    counts = np.array([np.sum(ends & attacks & (prev != key)), np.sum(ends & attacks & (prev == key))])
    return starts, y, counts


def objective(labels, shared, pitch, penalty):
    starts, y, counts = targets(labels)
    n, keys, width = pitch.shape
    by_key = np.ascontiguousarray(pitch.reshape(-1, width), dtype=np.float64)
    common = np.ascontiguousarray(shared, dtype=np.float64)
    observed = np.r_[(common.T @ y.sum(axis=1)).ravel(),
                     (by_key.T @ y.reshape(-1, 3)).ravel(), counts]

    def value(w):
        weights = w[:-2].reshape(-1, 3)
        scores = (by_key @ weights[-width:]).reshape(n, keys, 3)
        scores += (common @ weights[:-width])[:, None, :]
        with np.errstate(over="raise", invalid="raise"):
            total, grad, transitions = partition(np.exp(scores), np.exp(w[-2:]), starts)
        expected = np.r_[(common.T @ grad.sum(axis=1)).ravel(),
                         (by_key.T @ grad.reshape(-1, 3)).ravel(), transitions]
        loss = total - observed @ w + penalty * (w @ w) / 2
        return loss, expected - observed + penalty * w

    return value, np.zeros(len(observed))


def fit(paths, penalty=1.0):
    if not np.isfinite(penalty) or penalty <= 0:
        raise ValueError("正则强度必须为正数")
    source, rows, common, pitch = load(paths)
    if not np.any(rows[:, 2]) or not np.any(rows[:, 1] == 0):
        raise ValueError("需要同时覆盖起音和休止")
    loss, initial = objective(rows, common, pitch, penalty)
    result = minimize(loss, initial, method="L-BFGS-B", jac=True, options={"ftol": 1e-8})
    if not result.success or not np.isfinite(result.x).all():
        raise RuntimeError("训练没有收敛")
    return {"version": 1, "sources": source, "weights": result.x.tolist()}, result


def main():
    p = argparse.ArgumentParser()
    p.add_argument("output", type=Path)
    p.add_argument("training", nargs="+", type=Path)
    p.add_argument("--penalty", type=float, default=1.0)
    args = p.parse_args()
    model, report = fit(args.training, args.penalty)
    fd = os.open(args.output, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    with os.fdopen(fd, "w") as out:
        json.dump(model, out, separators=(",", ":"), allow_nan=False)
    print("训练完成", report.nit, "轮。")


if __name__ == "__main__":
    main()
