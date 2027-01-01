"""按一个固定比例同时改变时间与音高。只测已有本机分轨后的输入。"""
import argparse
import os
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from scipy.signal import resample_poly

UP = 2973
DOWN = 2500


def scale(path):
    size = path.stat().st_size
    length = size // 2
    if size % 2 or length < 662 or length * UP > 360 * 22050 * DOWN:
        raise ValueError("PCM 不完整，或超出两种速度均可处理的长度")
    x = np.fromfile(path, dtype="<i2")
    y = resample_poly(x.astype("float32"), UP, DOWN)
    return np.round(y).clip(-32768, 32767).astype("<i2")


def pair(original, dest, *, verify):
    inputs = [original / name for name in ("mix.pcm", "vocal.pcm")]
    if inputs[0].stat().st_size != inputs[1].stat().st_size:
        raise ValueError("两路时钟不一致")
    if verify:
        for path in inputs:
            result = scale(path)
            saved = dest / path.name
            if saved.stat().st_size != result.nbytes or not np.array_equal(
                result, np.fromfile(saved, dtype="<i2")
            ):
                raise ValueError("输入没有使用相同录音和变速方式")
        return
    # 仅在新目录里输出。拒绝复用任何已有测量目录。
    if dest.exists() or dest.is_symlink():
        raise FileExistsError("实验目标已存在")
    with TemporaryDirectory(dir=dest.parent) as work:
        temp = Path(work) / "input"
        temp.mkdir(mode=0o700)
        for path in inputs:
            fd = os.open(temp / path.name, os.O_WRONLY | os.O_EXCL | os.O_CREAT, 0o600)
            with os.fdopen(fd, "wb") as out:
                scale(path).tofile(out)
        temp.rename(dest)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("original", type=Path)
    parser.add_argument("slow", type=Path)
    parser.add_argument("--verify", action="store_true")
    args = parser.parse_args()
    try:
        pair(args.original, args.slow, verify=args.verify)
    except (OSError, ValueError):
        parser.error("请检查本机两路 PCM、实验目录和变速结果")


if __name__ == "__main__":
    main()
