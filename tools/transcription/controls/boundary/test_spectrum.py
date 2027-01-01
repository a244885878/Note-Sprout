import unittest

import numpy as np

from controls.boundary.spectrum import RATE, WIDTH, SIZE, measure, _bands


class BoundaryTest(unittest.TestCase):
    def test_quiet_and_padding(self):
        for length in (662, RATE, 66201):
            out = measure(np.zeros(length, dtype="<i2"))
            self.assertEqual(out.shape, ((length * 100 + RATE - 1) // RATE, 3))
            self.assertFalse(np.any(out))
        for data in (np.zeros(661, "<i2"), np.zeros((800, 2), "<i2"), np.zeros(800)):
            with self.assertRaises(ValueError):
                measure(data)

    def test_peak_uses_two_adjacent_non_overlapping_windows(self):
        pcm = np.zeros(3 * RATE, dtype="<i2")
        pcm[2 * RATE:] = np.rint(8000 * np.sin(2 * np.pi * 300 * np.arange(RATE) / RATE))
        result = measure(pcm)
        self.assertEqual(result[200, 0], 1.)
        self.assertGreater(result[200, 1], 1.)
        self.assertGreater(result[200, 2], 1.)
        np.testing.assert_allclose(result[236], 0, atol=1e-9)
        self.assertEqual(measure(pcm[::-1])[100, 2], 0.)

    def test_clock_and_batch_boundary(self):
        x = np.random.default_rng(17).integers(-5000, 5000, 4 * RATE, dtype="<i2")
        measured = measure(x)
        for i in (51, 253, 254, 255, 256, 257):
            p = round(i * RATE / 100)
            y = x[p - WIDTH:p + WIDTH].reshape(2, WIDTH)
            a, b = np.abs(np.fft.rfft(y * np.hanning(WIDTH) / 32768, SIZE)) @ _bands()
            expected = 1 - a @ b / (np.linalg.norm(a) * np.linalg.norm(b))
            self.assertAlmostEqual(measured[i, 0], expected, places=12)
