"""换键对照增加中心窗。原有基频和复测基频均读取相同的五个窗口。"""

import json
import sys

from ..logistic import samples
from .choice import CHANNELS, WIDTH, fit

TIMING_WIDTH = WIDTH + 2 * CHANNELS


if __name__ == "__main__":
    values = samples(sys.stdin.buffer, sys.argv[1:]).reshape(-1, 2 + TIMING_WIDTH)
    print(json.dumps(fit(values, width=TIMING_WIDTH).tolist(), allow_nan=False))
