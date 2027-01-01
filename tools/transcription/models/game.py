"""独立运行 GAME small 的四个 ONNX 图。只读本地的官方 1.0.3 发布包。"""
from contextlib import contextmanager
import json
from zipfile import ZipFile

import numpy as np
import onnx
import onnxruntime as ort
from scipy.signal import resample_poly

from study.windows import check

DIGEST = "00ba0c64115b6b874d9ea4afd3e6cf822abda2a04e52569233b0a044fd40e4e8"


def session(package, name):
    options = ort.SessionOptions()
    options.intra_op_num_threads = options.inter_op_num_threads = 1
    model = package.read("GAME-1.0.3-small-onnx/" + name + ".onnx")
    if name == "segmenter":
        # 把唯一的均匀随机张量移到调用端。保持分布、形状和每轮独立采样，
        # 使同一轮的原混音和分离人声可以共用可复现的随机流。
        graph = onnx.load_model_from_string(model)
        (random,) = [p for p in graph.graph.node if p.op_type == "RandomUniformLike"]
        arg = onnx.helper.make_tensor_value_info(
            random.output[0], onnx.TensorProto.FLOAT, ["B", "T"]
        )
        graph.graph.input.append(arg)
        graph.graph.node.remove(random)
        onnx.checker.check_model(graph)
        model = graph.SerializeToString()
    return ort.InferenceSession(model, options, providers=["CPUExecutionProvider"])


def f32(x):
    return np.asarray(x, dtype=np.float32)


@contextmanager
def load(weights, seed, language="zh"):
    check(weights, DIGEST)
    with ZipFile(weights) as package:
        languages = json.loads(package.read("GAME-1.0.3-small-onnx/config.json"))["languages"]
        if language not in languages:
            raise ValueError("模型没有所指定的语种")
        language_id = np.array([languages[language]], dtype=np.int64)
        encoder, segmenter, duration, pitch = (
            session(package, key) for key in ("encoder", "segmenter", "bd2dur", "estimator")
        )

    def infer(pcm, origin):
        waveform = resample_poly(pcm, 2, 1)
        features, embedding, mask = encoder.run(None, {
            "waveform": waveform[None], "duration": f32([len(waveform) / 44100])
        })
        known = edges = np.zeros_like(mask)
        rng = np.random.default_rng([seed, origin])
        for step in range(8):
            (edges,) = segmenter.run(None, {
                "x_seg": features, "language": language_id,
                "known_boundaries": known, "prev_boundaries": edges, "maskT": mask,
                "threshold": f32(0.2), "radius": np.array(2, dtype=np.int64),
                "t": f32([step / 8]),
                "/RandomUniformLike_output_0": rng.random(mask.shape, dtype=np.float32),
            })
        lengths, valid = duration.run(None, {"boundaries": edges, "maskT": mask})
        sounding, keys = pitch.run(None, {
            "x_est": embedding, "boundaries": edges, "maskT": mask,
            "maskN": valid, "threshold": f32(0.2),
        })
        clock = 0
        notes = []
        for i in np.flatnonzero(valid[0]):
            end = clock + round(float(lengths[0, i]) * 1000)
            if sounding[0, i] and end > clock:
                notes.append((origin + clock, origin + end, float(keys[0, i])))
            clock = end
        if abs(clock - len(pcm) / 22.05) >= 21:
            raise ValueError("模型时长与输入不一致")
        return notes

    yield infer
