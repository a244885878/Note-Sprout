"""本机独立测音。只接收分轨或混音，不接受参照、歌词或预测。"""
import sys

import numpy as np


def tracks(pcm):
    import parselmouth as pm

    if pcm.ndim != 1 or not 662 <= len(pcm) <= 360 * 22050:
        raise ValueError("无效的单声道测量长度")
    source = pm.Sound(pcm.astype(np.float64) / 32768, sampling_frequency=22050)
    rows = []
    for algorithm in (source.to_pitch_ac, source.to_pitch_cc):
        pitch = algorithm(time_step=.005, pitch_floor=65, pitch_ceiling=1050, very_accurate=True)
        hz = pitch.selected_array["frequency"]
        midi = np.where(hz > 0, 69 + 12 * np.log2(np.maximum(hz, 1.) / 440), 0)
        # 两种方法的帧原点不同，保留原生时钟，不能只按帧下标配对。
        rows.append(np.column_stack((pitch.xs() * 1000, midi, pitch.selected_array["strength"])))
    if not all(np.isfinite(data).all() for data in rows):
        raise ValueError("音高测量失败")
    return rows


def measure(pcm):
    """保留诊断工具原来的时间和音高双列协议。"""
    return [lane[:, :2] for lane in tracks(pcm)]


if __name__ == "__main__":
    try:
        data = sys.stdin.buffer.read(360 * 22050 * 2 + 1)
        observations = measure(np.frombuffer(data, dtype="<i2"))
        for lane in observations:
            sys.stdout.buffer.write(len(lane).to_bytes(4, "little"))
            sys.stdout.buffer.write(lane.astype("<f8").tobytes())
    except (ImportError, OSError, RuntimeError, ValueError):
        sys.exit("无法复核，检查本机 Praat 依赖和 PCM 输入。")
