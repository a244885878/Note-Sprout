from itertools import product
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np

from .chain import partition
from .fit import load, objective, targets


def enumerate_paths(scores, bonuses):
    """用所有逐帧状态和同键重起的组合独立核对短序列。"""
    n, keys, _ = scores.shape
    values = []
    for route in product(range(-1, keys), repeat=n):
        positions = [t for t in range(1, n) if route[t] == route[t - 1] >= 0]
        for flags in product([False, True], repeat=len(positions)):
            new = dict(zip(positions, flags))
            last = -3
            total = sum(scores[t, k, 0] for t, k in enumerate(route) if k >= 0)
            for t in range(1, n):
                before, now = route[t - 1:t + 1]
                if before == now and not new.get(t, False):
                    continue
                if before >= 0:
                    if t - last < 3:
                        break
                    total += scores[t, before, 2]
                if now >= 0:
                    last = t
                    total += scores[t, now, 1]
                    if before >= 0:
                        total += bonuses[int(now == before)]
            else:
                values.append(total)
    return np.logaddexp.reduce(values)


class ChainTest(unittest.TestCase):
    def test_exact_normalizer(self):
        rng = np.random.default_rng(12)
        scores = rng.normal(size=(9, 2, 3))
        bonuses = np.array([-1.25, 0.35])
        starts = np.array([True, False, False, False, True, False, False, False, False])
        exact = enumerate_paths(scores[:4], bonuses) + enumerate_paths(scores[4:], bonuses)
        total, grad, edge = partition(np.exp(scores), np.exp(bonuses), starts)
        self.assertAlmostEqual(total, exact, places=10)
        np.testing.assert_allclose(grad[starts, :, 1:], 0)
        self.assertTrue((edge > 0).all())

    def test_all_gradients(self):
        rng = np.random.default_rng(7124)
        rows = np.array([[1, 0, 0], [0, 66, 1], [0, 66, 0], [0, 66, 0], [0, 66, 1],
                         [1, 28, 0], [0, 27, 1], [0, 27, 0], [0, 27, 0], [0, 0, 0]])
        shared = rng.normal(size=(len(rows), 3))
        keys = rng.normal(size=(len(rows), 88, 2))
        f, w = objective(rows, shared, keys, 0.5)
        w += rng.normal(size=len(w))
        _, actual = f(w)
        delta = 1e-5
        expected = [(f(w + d)[0] - f(w - d)[0]) / (2 * delta)
                    for d in np.eye(len(w)) * delta]
        np.testing.assert_allclose(actual, expected, rtol=1e-6, atol=1e-8)

    def test_censored_edges(self):
        first = np.array([[1, 42, 0], [0, 41, 1], [1, 0, 0]])
        starts, y, counts = targets(first)
        self.assertEqual(starts.tolist(), [True, False, True])
        self.assertEqual(counts.tolist(), [1, 0])
        self.assertEqual(y[:, :, 2].sum(), 1)
        for row in ([0, 0, 0], [0, 42, 0], [0, 41, 1], [1, 22, 1], [1, 12, 0]):
            with self.assertRaises(ValueError):
                targets(np.array([*first[:2], row]))

    def test_layout_and_repeated_files(self):
        with TemporaryDirectory() as folder:
            a = Path(folder) / "a"
            b = Path(folder) / "b"
            for file, common, key in [(a, 41, 16), (b, 81, 32)]:
                np.array([1, 10, 88, common, key, 1, 0, 0, *([1] * (common + 88 * key))],
                         dtype="<f4").tofile(file)
                self.assertEqual(load([file])[2].shape, (1, common))
            for files in ([], [a, a], [a, b]):
                with self.assertRaises(ValueError):
                    load(files)
            data = a.read_bytes()
            for broken in (b"", data[:-1], data + b"1", data[:32] + bytes(4) + data[36:],
                           data[:-4] + np.float32(np.nan).tobytes(),
                           data[:-4] + np.float32(1.1).tobytes()):
                a.write_bytes(broken)
                with self.assertRaises(ValueError):
                    load([a])

    def test_no_wrap_or_fractional_labels(self):
        for labels in ([], [[0, 0, 0]], [[1, 108.5, 0]], [[1, 0, 0], [0, 0, 1]]):
            with self.assertRaises(ValueError):
                targets(np.asarray(labels))


if __name__ == "__main__":
    unittest.main()
