import unittest

from study.windows import assemble, predict, RATE


class WindowTest(unittest.TestCase):
    def join(self, left, right):
        return assemble([(0, [(*left, 45)]), (12000, [(*right, 52)])], 16 * RATE)

    def test_midpoint_belongs_to_next_window(self):
        row = (11900, 12100, 57)
        self.assertEqual(assemble([(0, [row]), (12000, [row])], 15 * RATE), [row])

    def test_crossing_and_nested(self):
        for left, right, cut in [
            ((11420, 12100), (11900, 12200), 12000),
            ((10900, 12500), (12000, 12100), 12050),
            ((11800, 11950), (11500, 12600), 11875),
            ((11000, 12000), (11999, 12200), 11999),
            ((11000, 12000), (12000, 12400), 12000),
        ]:
            self.assertEqual(
                self.join(left, right), [(left[0], cut, 45), (cut, right[1], 52)]
            )

    def test_real_duration_and_bad_input(self):
        self.assertEqual(assemble([(0, [(0, 1010, 61)])], RATE), [(0, 1000, 61)])
        for rows in [
            [], [(1, [])], [(0, [(0, 2, float("nan"))])],
            [(0, [(110, 400, 60), (120, 300, 50)])],
        ]:
            with self.assertRaises(ValueError):
                assemble(rows, RATE)

    def test_context_and_determinism(self):
        seen = []

        def observe(data, base):
            seen.append((len(data), base))
            return []

        self.assertEqual(predict(bytes(25 * RATE), observe), [])
        self.assertEqual(seen, [(14 * RATE, 0)] * 2 + [(15 * RATE, 10000)] * 2 + [(3 * RATE, 22000)])
        values = iter([[], [(0, 100, 70)]])
        with self.assertRaises(ValueError):
            predict(bytes(RATE), lambda *_: next(values))
