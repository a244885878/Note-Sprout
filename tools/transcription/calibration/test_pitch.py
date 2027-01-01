from io import BytesIO
import unittest

import numpy as np

from .logistic import samples
from .pitch import fit


class Calibration(unittest.TestCase):
    def test_framed_training_input(self):
        raw = np.array([.2, .3], dtype="<f4").tobytes()
        stream = BytesIO(raw + b"next")
        np.testing.assert_allclose(samples(stream, ["8"]), [.2, .3])
        self.assertEqual(stream.read(), b"next")
        np.testing.assert_allclose(samples(BytesIO(raw), []), [.2, .3])
        for args in (["0"], ["-4"], ["3"], ["12"], ["8", "8"]):
            with self.assertRaises(ValueError):
                samples(BytesIO(raw), args)

    def test_shared_and_reversed(self):
        rows = np.random.default_rng(11).random((160, 2, 4))
        rows[:, 0, 1] *= .5
        rows[:, :, 2] = 1
        w = fit(rows)
        self.assertLess(w[1], 0)
        self.assertAlmostEqual(w[2], 0)
        np.testing.assert_allclose(w, -fit(rows[:, ::-1]), atol=1e-7)
        np.testing.assert_allclose(fit(rows[::-1]), w, atol=1e-7)
        shared = fit(rows, True)
        self.assertTrue((shared == shared[0]).all())
        self.assertLess(shared[0], 0)

    def test_agreement_does_not_invent_preference(self):
        x = np.random.default_rng(12).random((50, 1, 4))
        np.testing.assert_allclose(fit(np.repeat(x, 2, axis=1)), 0)
        for bad in (x, x[:0], np.full((1, 2, 4), np.nan), np.full((1, 2, 4), 1.1)):
            with self.assertRaises(ValueError):
                fit(bad)
