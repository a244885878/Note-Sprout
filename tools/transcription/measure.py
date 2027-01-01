"""读入本机的一路 22.05 kHz 16 位小端单声道 PCM。只写新的私有对照文件。"""
from argparse import ArgumentParser
import json
import os
from pathlib import Path

import numpy as np

from study.windows import predict, RATE


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("model", choices=["game", "some"])
    parser.add_argument("weights", type=Path)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--source", type=Path, help="SOME 推理源码压缩包")
    parser.add_argument("--seed", type=int, default=0, help="GAME 的试验编号")
    parser.add_argument("--language", choices=["zh", "en", "ja", "yue"],
                        help="GAME 实验组预先指定的语种，默认 zh")
    args = parser.parse_args()
    size = args.input.stat().st_size
    if size % 2 or not RATE <= size // 2 <= 360 * RATE:
        parser.error("需要一到三百六十秒的完整单声道采样")
    if args.output.exists():
        parser.error("请提供未使用的输出路径")
    if args.model == "game":
        if args.seed < 0 or args.source:
            parser.error("GAME 需使用非负的试验编号，无需源码包")
        from models.game import load
        engine = load(args.weights, args.seed, args.language or "zh")
    else:
        if not args.source or args.seed or args.language:
            parser.error("请提供固定版本的 SOME 源码包，该模型不接受语种或其他试验编号")
        from models.some import load
        engine = load(args.weights, args.source)
    pcm = np.fromfile(args.input, dtype="<i2").astype("float32") / 32768
    with engine as infer:
        track = predict(pcm, infer)
    data = json.dumps([[a, b, int(k + 0.5)] for a, b, k in track], separators=(",", ":"))
    with os.fdopen(os.open(args.output, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w", encoding="utf-8") as out:
        out.write(data)


if __name__ == "__main__":
    main()
