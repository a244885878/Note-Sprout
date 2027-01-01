import unittest

import numpy as np

from .interval import KEYS, WIDTH, fit


class Selection(unittest.TestCase):
    def examples(self):
        x = np.zeros((100, 1 + WIDTH), dtype=np.float32)
        x[::2, 0] = 1
        x[:, 1] = 1
        x[:, 2:6] = [0.9, 0.4, 0.2, 0.7]
        return x

    def test_balance_and_label_reversal(self):
        x = self.examples()
        np.testing.assert_allclose(fit(x), 0, atol=1e-9)
        x[:, -1] = x[:, 0]
        w = fit(x)
        self.assertEqual(w.shape, (KEYS + WIDTH,))
        self.assertGreater(w[WIDTH], 1)
        self.assertLess(w[0], 0)
        np.testing.assert_allclose(fit(x[::-1]), w, atol=1e-8)
        x[:, 0] = 1 - x[:, 0]
        np.testing.assert_allclose(fit(x), -w, atol=1e-8)

    def test_interval_offsets_are_learned_and_unseen_distances_are_neutral(self):
        x = self.examples()
        x[::2, 1] = 3
        x[1::2, 1] = KEYS - 1
        w = fit(x)
        self.assertGreater(w[WIDTH + 3], 0)
        self.assertLess(w[WIDTH + KEYS - 1], 0)
        self.assertEqual(np.count_nonzero(w[WIDTH + 1:]), 2)
        x[:, 0] = 1 - x[:, 0]
        np.testing.assert_allclose(fit(x), -w, atol=1e-8)

    def test_requires_real_disagreements_and_both_outcomes(self):
        x = self.examples()
        for bad in (x[:, :-1], x[:0], x[::2], x.ravel()):
            with self.assertRaises(ValueError):
                fit(bad)
        for col, value in ((0, 2), (1, 0), (1, 1.5), (1, KEYS), (3, -1), (3, 1.1), (7, np.nan), (2, np.inf)):
            bad = x.copy()
            bad[0, col] = value
            with self.assertRaises(ValueError):
                fit(bad)
