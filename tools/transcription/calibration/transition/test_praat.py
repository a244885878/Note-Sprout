import io
import unittest
from importlib.util import find_spec

import numpy as np

from .praat import align, measure


class PitchClocks(unittest.TestCase):
    def test_use_measured_origins_and_abstain_outside(self):
        values = np.array([[12.6, 52, .4], [17.6, 0, .9], [22.6, 57, .8]])
        at = np.array([5, 10, 15, 20, 25, 30])
        first = align(values, at)
        np.testing.assert_allclose(first, [[0, 0], [0, 0], [52, .4], [0, 0], [57, .8], [0, 0]])
        values[:, 0] -= .2
        second = align(values, at)
        np.testing.assert_allclose(second, [[0, 0], [52, .4], [0, 0], [57, .8], [0, 0], [0, 0]])

    def test_reject_broken_clock_or_stream(self):
        for bad in (np.zeros((0, 3)), np.zeros((2, 3)), np.zeros((3, 2)),
                    np.array([[0, 60, 1.1]]), np.array([[0, np.nan, 1.]])):
            with self.assertRaises(ValueError):
                align(bad, np.array([0.]))
        for n in (0, 500, 1000, 360 * 22050 + 1):
            with self.assertRaises(ValueError):
                measure(io.BytesIO(bytes(1200)), n)

    @unittest.skipUnless(find_spec("parselmouth"), "需要本机 praat-parselmouth")
    def test_native_and_atypical_final_frame(self):
        t = np.arange(22051) / 22050
        pcm = np.round(8000 * np.sin(2 * np.pi * 440 * t)).astype("<i2")
        stream = io.BytesIO(pcm.tobytes() + b"tail")
        result = measure(stream, len(pcm))
        self.assertEqual(result.shape, (101, 4))
        self.assertEqual(stream.read(), b"tail")
        np.testing.assert_allclose(result[10:90, ::2], 69., atol=.1)
        self.assertTrue((result[10:90, 1::2] > .9).all())
        self.assertFalse(result[-1].any())
        self.assertFalse(measure(io.BytesIO(bytes(pcm.nbytes)), len(pcm)).any())
