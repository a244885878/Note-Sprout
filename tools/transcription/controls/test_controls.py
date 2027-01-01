from collections import Counter
import unittest

import numpy as np

from controls.pulses import generate, RATE
from study.windows_from_voice import select


class ControlsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dry, cls.mix, cls.ref = generate()

    def test_pulse_matrix(self):
        self.assertEqual(self.dry.shape, (120 * RATE,))
        self.assertEqual(self.mix.shape, (240 * RATE, 2))
        self.assertEqual(self.dry.dtype, np.dtype("<i2"))
        self.assertTrue(np.array_equal(self.mix[:, 0], self.mix[:, 1]))
        self.assertEqual(len(self.ref["reference"]), 192)
        self.assertEqual(len(self.ref["sections"]), 120)
        self.assertEqual(set(Counter(s["kind"] for s in self.ref["sections"]).values()), {24})
        for s in self.ref["sections"]:
            a, b = s["start"], s["end"]
            notes = [row for row in self.ref["reference"] if a <= row[0] < b]
            self.assertEqual(len(notes), 1 if s["kind"] in {"level", "vibrato"} else 2)
            self.assertTrue(all(a < start < end < b for start, end, _ in notes))
            if len(notes) == 2:
                self.assertEqual(notes[1][0] - notes[0][0], s["span"])
                self.assertEqual(notes[1][0] - notes[0][1], 20 if s["kind"] == "repeat" else 0)
                distance = {"repeat": 0, "legato": 1, "connected": 4}[s["kind"]]
                self.assertEqual(abs(notes[0][2] - notes[1][2]), distance)

    def test_selection_uses_only_source(self):
        a = select(self.dry)
        self.assertEqual(a, select(self.dry.copy()))
        self.assertEqual(Counter(s["kind"] for s in a), {"fast": 3, "ordinary": 1, "quiet": 1})
        self.assertTrue(all(s["end"] - s["start"] == 6000 for s in a))
        self.assertTrue(all(x["end"] + 2000 <= y["start"] for x, y in zip(a, a[1:])))

    def test_invalid_inputs(self):
        for pcm in [self.dry[:RATE], self.mix, np.zeros(60 * RATE, dtype="<i2")]:
            with self.assertRaises(ValueError):
                select(pcm)
