import unittest

import numpy as np

from .choice import WIDTH, fit, objective
from .timing import TIMING_WIDTH


class Choices(unittest.TestCase):
    def test_grouped_likelihood_and_gradient(self):
        # 两个换键选项和保持同分时，三者各占 1/3。另一组只有保持和一个备选。
        x = np.array([[1., 0], [1., .5], [1., .75]])
        selected = np.array([0., 1., 0.])
        first, group = np.array([0, 2]), np.array([0, 0, 1])
        loss = lambda v: objective(v, x, selected, first, group)
        value, _ = loss(np.zeros(2))
        self.assertAlmostEqual(value, np.log(6) / 2)
        for w in (np.array([.45, -.92]), np.array([5000., -3500.])):
            q, grad = loss(w)
            self.assertTrue(np.isfinite(q) and np.isfinite(grad).all())
        w = np.array([.45, -.92])
        _, grad = loss(w)
        for i, d in enumerate(np.eye(2) * 1e-5):
            self.assertAlmostEqual((loss(w+d)[0] - loss(w-d)[0]) / 2e-5, grad[i], places=7)

    def test_native_evidence_is_measured_against_same_choices(self):
        rng = np.random.default_rng(129)
        rows = np.zeros((300, 2 + WIDTH))
        rows[::3, 0] = 1
        rows[1::6, 1] = 1
        rows[:, 2:9] = rng.random((len(rows), 7))
        np.testing.assert_allclose(fit(rows), 0, atol=1e-6)
        rows[:, -1] = rows[:, 1]
        weights = fit(rows)
        self.assertEqual(weights.shape, (1 + WIDTH,))
        self.assertGreater(weights[-1], 1.)
        # 交换同一时刻的两个选项，结果不依赖候选枚举顺序。
        flipped = rows.copy()
        flipped[::3, 1:] = rows[1::3, 1:]
        flipped[1::3, 1:] = rows[::3, 1:]
        np.testing.assert_allclose(fit(flipped), weights, atol=1e-7)

    def test_incomplete_and_impossible_groups_are_rejected(self):
        rows = np.zeros((4, 2 + WIDTH))
        rows[::2, 0] = 1
        rows[0, 1] = 1
        for bad in (rows[1:], rows[:2], rows[:0], rows[:, :-1], np.full_like(rows, np.nan)):
            with self.assertRaises(ValueError):
                fit(bad)
        for i, j, v in [(1, 1, 1), (1, 0, .5), (0, 1, 0), (1, 7, np.inf)]:
            broken = rows.copy()
            broken[i, j] = v
            with self.assertRaises(ValueError):
                fit(broken)

    def test_symmetric_window_has_a_matched_baseline(self):
        rows = np.zeros((120, 2 + TIMING_WIDTH))
        rows[::2, 0] = 1
        rows[::4, 1] = 1
        # 原有基频的中心窗已经完全给出目标，单凭新增的时间分辨率不应获得额外权重。
        rows[:, -4] = rows[:, 1]
        np.testing.assert_allclose(fit(rows, width=TIMING_WIDTH), 0., atol=1e-6)
        rows[:, -4] = 0
        rows[:, -1] = rows[:, 1]
        weights = fit(rows, width=TIMING_WIDTH)
        self.assertEqual(weights.shape, (1 + TIMING_WIDTH,))
        self.assertGreater(weights[-1], 1)
        with self.assertRaises(ValueError):
            fit(rows)
        with self.assertRaises(ValueError):
            fit(rows[:, :2 + WIDTH], width=TIMING_WIDTH)
