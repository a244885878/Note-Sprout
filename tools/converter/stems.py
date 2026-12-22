# /// script
# requires-python = ">=3.11,<3.15"
# dependencies = ["torch==2.11.0", "torchaudio==2.11.0", "imageio-ffmpeg==0.6.0", "numpy>=2,<3"]
# ///
"""音芽可选的本地分轨工具。运行 uv run stems.py "歌曲.mp3"。"""
import argparse
import os
import subprocess
import tempfile
import wave
from pathlib import Path

import imageio_ffmpeg
import numpy as np
import torch
from torchaudio.pipelines import HDEMUCS_HIGH_MUSDB_PLUS as pipeline

RATE = pipeline.sample_rate


def decode(source):
    if not source.is_file():
        raise ValueError("请选择本机音频文件。")
    # 禁止加载外部播放列表或远端输入。多取一秒用于识别超时，避免悄悄截断。
    process = subprocess.run([
        imageio_ffmpeg.get_ffmpeg_exe(), "-nostdin", "-v", "error",
        "-protocol_whitelist", "file", "-i", str(source.resolve()), "-vn",
        "-map", "0:a:0", "-t", "361", "-ar", str(RATE), "-ac", "2",
        "-f", "f32le", "pipe:1"
    ], stdout=subprocess.PIPE, timeout=180, check=True)
    audio = np.frombuffer(process.stdout, dtype="<f4").reshape(-1, 2)
    if not 0 < len(audio) <= 360 * RATE or not np.isfinite(audio).all():
        raise ValueError("请选择 6 分钟以内的有效音频。")
    return torch.from_numpy(audio.T.copy())


@torch.inference_mode()
def separate(audio):
    torch.set_num_threads(min(4, os.cpu_count() or 1))
    model = pipeline.get_model()
    # 每段两侧各保留一秒上下文，只拼接中间部分，减少分段边缘的杂音。
    size = 6 * RATE
    length = audio.shape[-1]
    for start in range(0, length, size):
        stop = min(start + size, length)
        left, right = max(0, start - RATE), min(length, stop + RATE)
        chunk = audio[:, left:right]
        mean, scale = chunk.mean(), chunk.std().clamp_min(1e-6)
        batch = torch.nn.functional.pad((chunk - mean) / scale, (RATE - start + left, RATE + stop - right))
        result = model(batch.unsqueeze(0))[0, :, :, RATE:RATE + stop - start] * scale
        tracks = dict(zip(model.sources, result.unbind(0)))
        tracks["backing"] = audio[:, start:stop] - tracks["vocals"]
        for name, part in tracks.items():
            yield name, part
        print(f"分轨进度 {stop / length:.0%}", flush=True)


def main():
    parser = argparse.ArgumentParser(description="生成可用音芽转谱的本地 WAV 音轨")
    parser.add_argument("source", type=Path)
    parser.add_argument("--wav", action="store_true", help="仅用 FFmpeg 转为 WAV，不下载模型")
    args = parser.parse_args()
    audio = decode(args.source)
    # 单声道 44.1 kHz，最长六分钟的单个音轨仍能在网页中打开。
    with tempfile.TemporaryDirectory(dir=args.source.parent) as work:
        folder = Path(work)
        tracks = [("original", audio)] if args.wav else separate(audio)
        for name, part in tracks:
            pcm = (part.mean(0).clamp(-1, 1) * 32767).numpy().astype("<i2")
            with (folder / (name + ".pcm")).open("ab") as handle:
                handle.write(pcm.tobytes())
        output = Path(tempfile.mkdtemp(prefix="notesprout-", dir=args.source.parent))
        for raw in folder.glob("*.pcm"):
            with wave.open(str(output / (raw.stem + ".wav")), "wb") as target:
                target.setparams((1, 2, RATE, 0, "NONE", ""))
                target.writeframes(raw.read_bytes())
    print("完成。请把所需的 WAV 拖入转谱工具。输出目录", output.resolve())


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as exc:
        raise SystemExit(f"处理失败，请检查文件、磁盘空间和首次下载模型时的网络。{exc}")
