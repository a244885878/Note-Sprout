"""两种离线模型共用的时间轴，窗口归属不参考键位或歌曲内容。"""
from hashlib import file_digest
import math
from pathlib import Path
from typing import Callable


def check(path: Path, digest: str):
    with path.open("rb") as stream:
        if file_digest(stream, "sha256").hexdigest() != digest:
            raise ValueError("实验文件与已核验版本不符")


RATE = 22050
SPAN = 12 * RATE
CONTEXT = 2 * RATE
Note = tuple[int, int, float]


def assemble(segments: list[tuple[int, list[Note]]], samples: int) -> list[Note]:
    """输入为原曲上的绝对毫秒时间，保留中点属于当前核心窗口的事件。"""
    if samples <= 0 or len(segments) != (samples + SPAN - 1) // SPAN:
        raise ValueError("分窗不完整")
    limit = math.ceil(samples * 1000 / RATE)
    track: list[Note] = []
    for index, (core, events) in enumerate(segments):
        if core != index * 12000:
            raise ValueError("窗口顺序或位置错误")
        last = max(0, core - 2000)
        for start, end, key in events:
            if not (last <= start < end <= core + 14000 + 20 and 0 < key <= 127):
                raise ValueError("模型事件不符合时间轴或音域")
            last = end
            if not core * 2 <= start + end < (core + 12000) * 2:
                continue
            end = min(end, limit)
            if start >= end:
                continue
            if track and start < track[-1][1]:
                # 一个长音可能把另一个窗口的短音完全包住。取交集的中点，
                # 不能直接平均短音起点与长音尾部，否则可能截成负时长。
                left, right, pitch = track[-1]
                lower, upper = max(start, left), min(end, right)
                edge = (lower + upper) // 2
                if not (lower < upper and left < edge < end):
                    raise ValueError("相邻窗口无法保持时间顺序")
                track[-1] = (left, edge, pitch)
                start = edge
            track.append((start, end, key))
    return track


def predict(pcm, infer: Callable) -> list[Note]:
    segments = []
    for core in range(0, len(pcm), SPAN):
        lo = max(0, core - CONTEXT)
        clip = pcm[lo:core + SPAN + CONTEXT]
        origin = lo * 1000 // RATE
        notes = infer(clip, origin)
        if core < 2 * SPAN and notes != infer(clip, origin):
            raise ValueError("相同输入的前两窗未能重复推理")
        segments.append((core * 1000 // RATE, notes))
    return assemble(segments, len(pcm))
