import unittest

import numpy as np

from .response import COLUMNS, DETAIL, fit, held_logits


def sample():
    rng = np.random.default_rng(1802)
    out = rng.normal(size=(384, COLUMNS))
    out[:, 0] = 0
    out[::96, 0] = 1
    out[:, -DETAIL:] = np.abs(out[:, -DETAIL:])
    out[:, 1] = out[:, -1] > .84
    return out


class Response(unittest.TestCase):
    def test_held_labels_cannot_change_their_own_prior(self):
        data = sample()
        def predict():
            return held_logits(data[:, 2:-DETAIL], data[:, 1], data[:, 0].astype(bool))

        before = predict()
        data[96:192, 1] = 1 - data[96:192, 1]
        after = predict()
        np.testing.assert_array_equal(before[96:192], after[96:192])
        self.assertGreater(np.max(abs(before[:96] - after[:96])), .01)

    def test_recording_order_and_units_do_not_change_the_response(self):
        data = sample()
        weights = fit(data)
        self.assertEqual(weights.shape, (DETAIL + 1,))
        self.assertGreater(weights[-1], 1)
        self.assertAlmostEqual(weights[0] + weights[1:] @ data[:, -DETAIL:].mean(axis=0), 0)
        shuffled = np.concatenate(np.split(data, 4)[::-1])
        shuffled[:, -1] *= 4
        weights[-1] /= 4
        np.testing.assert_allclose(fit(shuffled), weights, atol=1e-6)

    def test_constant_values_cannot_shift_all_onsets(self):
        data = sample()
        data[:, -DETAIL:] = 3
        np.testing.assert_array_equal(fit(data), np.zeros(1 + DETAIL))

    def test_reject_broken_groups_and_missing_evidence(self):
        data = sample()
        for bad in (data[:0], data[:, 1:], data[:96], data[1:], np.full_like(data, np.nan)):
            with self.assertRaises(ValueError):
                fit(bad)
        for i, value in [(0, .5), (1, 2), (-1, -1)]:
            bad = data.copy()
            bad[3, i] = value
            with self.assertRaises(ValueError):
                fit(bad)
        data[:96, 1] = 1
        with self.assertRaises(ValueError):
            fit(data[:192])
