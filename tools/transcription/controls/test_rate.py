from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np

from .rate import pair


class RateTest(unittest.TestCase):
    def test_pair_and_content_verification(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            dest = root / "new"
            for i, key in enumerate(("vocal", "mix")):
                signal = np.zeros(22050, dtype="<i2")
                signal[2500 + i * 2500] = 18000
                signal.tofile(root / (key + ".pcm"))
            pair(root, dest, verify=False)
            pair(root, dest, verify=True)
            with self.assertRaises(FileExistsError):
                pair(root, dest, verify=False)
            for i, key in enumerate(("vocal", "mix")):
                result = np.fromfile(dest / (key + ".pcm"), dtype="<i2")
                self.assertEqual(len(result), (22050 * 2973 + 2499) // 2500)
                self.assertEqual(np.argmax(result), 2973 * (i + 1))
            path = dest / "mix.pcm"
            path.write_bytes((dest / "vocal.pcm").read_bytes())
            with self.assertRaises(ValueError):
                pair(root, dest, verify=True)

    def test_bad_input_leaves_no_output(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            for b in (b"", bytes(5001), bytes(1200)):
                for name in ("mix.pcm", "vocal.pcm"):
                    (root / name).write_bytes(b)
                with self.assertRaises(ValueError):
                    pair(root, root / "test", verify=False)
                self.assertFalse((root / "test").exists())
            (root / "mix.pcm").write_bytes(bytes(5000))
            with self.assertRaises(ValueError):
                pair(root, root / "test", verify=False)


if __name__ == "__main__":
    unittest.main()
