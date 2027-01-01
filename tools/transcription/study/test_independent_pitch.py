import unittest
from importlib.util import find_spec

import numpy as np

from study.independent_pitch import measure


@unittest.skipUnless(find_spec("parselmouth"), "独立复核需要安装 praat-parselmouth")
class IndependentPitchTest(unittest.TestCase):
    def test_continuous_tone(self):
        t = np.arange(22050) / 22050
        pcm = np.round(10000 * np.sin(2 * np.pi * 220 * t)).astype("<i2")
        ac, cc = measure(pcm)
        self.assertNotEqual(ac[0, 0], cc[0, 0])
        for series in (ac, cc):
            self.assertEqual(series.shape[1], 2)
            np.testing.assert_allclose(np.diff(series[:, 0]), 5., atol=1e-6)
            self.assertAlmostEqual(float(np.median(series[:, 1])), 57, places=1)

    def test_unvoiced_and_invalid(self):
        for series in measure(np.zeros(22050, dtype="<i2")):
            self.assertFalse(np.any(series[:, 1]))
        for pcm in (np.zeros(400), np.zeros((1000, 2))):
            with self.assertRaises(ValueError):
                measure(pcm)
