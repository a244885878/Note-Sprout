import unittest

import numpy as np

from .renewal import BASE, WAVE, fit


class Renewal(unittest.TestCase):
    def test_new_signal_explains_the_label(self):
        rng = np.random.default_rng(12)
        rows = rng.normal(size=(512, 1 + BASE + WAVE))
        rows[:, 0] = rows[:, -1] > 0
        weights = fit(rows)
        self.assertTrue(np.isfinite(weights).all())
        self.assertGreater(weights[-1], 1)
        # 改变音量或单位不应改变标准化后学到的相对信息。
        scaled = rows.copy()
        scaled[:, -1] *= 8
        expected = weights.copy()
        expected[-1] /= 8
        np.testing.assert_allclose(fit(scaled), expected, atol=1e-6)

    def test_constant_wave_cannot_invent_a_correction(self):
        rows = np.zeros((48, 1 + BASE + WAVE))
        rows[::2, 0] = 1
        rows[:, 1] = np.arange(len(rows)) / len(rows)
        rows[:, 1+BASE:] = 4
        np.testing.assert_allclose(fit(rows), 0, atol=1e-7)
        rows[0, 0] = .5
        for bad in (rows, rows[:0], rows[:, :BASE], rows[1::2], np.full_like(rows, np.nan)):
            with self.assertRaises(ValueError):
                fit(bad)
