"""将 Google YAMNet 的官方权重转为浏览器可复用的 ONNX，保留与歌声有关的分类。

仅在更新模型时运行，依赖 h5py、numpy、onnx。无需 TensorFlow 或用户录音。
原始文件 https://storage.googleapis.com/audioset/yamnet.h5
网络结构 https://github.com/tensorflow/models/tree/master/research/audioset/yamnet
Copyright 2019 The TensorFlow Authors. Apache-2.0，见 public/pitch/YAMNet-LICENSE.txt。
用法 python tools/models/prepare-yamnet.py /path/to/yamnet.h5
"""

import hashlib
import sys
from pathlib import Path

import h5py
import numpy as np
from onnx import TensorProto, checker, helper, numpy_helper, save

# Official YAMNet weights, Apache 2.0. TensorFlow AudioSet class ids.
CLASSES = [0, 24, 25, 26, 27, 28, 29, 30, 31, 32, 249]


def export(source, output):
    if (
        hashlib.sha256(source.read_bytes()).hexdigest()
        != "13c3308955bbfaef262f175ac9c40e47b134573a93984f009220dd7cc12a1744"
    ):
        raise ValueError("YAMNet 原始权重校验失败")
    operators = []
    parameters = []

    def node(op, name, args, **options):
        operators.append(helper.make_node(op, args, [name], **options))
        return name

    def param(name, value):
        parameters.append(numpy_helper.from_array(np.ascontiguousarray(value), name))
        return name

    # 把推理时的批归一化折入卷积，逐个输出通道对称量化，保留浮点偏置与分类头。
    def weights(name, matrix):
        scale = np.maximum(
            np.max(np.abs(matrix), axis=tuple(range(1, matrix.ndim))) / 127, 1e-10
        )
        data = np.rint(matrix / scale.reshape((-1,) + (1,) * (matrix.ndim - 1))).astype(
            np.int8
        )
        return node(
            "DequantizeLinear",
            name,
            [
                param(name + ".int8", data),
                param(name + ".scale", scale),
                param(name + ".zero", np.zeros(scale.shape, np.int8)),
            ],
            axis=0,
        )

    with h5py.File(source) as model:

        def read(path, key):
            return model[f"{path}/{path}/{key}:0"][:]

        last = "patches"
        for i in range(1, 15):
            for layer in ["conv"] if i == 1 else ["depthwise_conv", "pointwise_conv"]:
                name = f"layer{i}/{layer}"
                step = 2 if i in (1, 3, 5, 7, 13) and layer != "pointwise_conv" else 1
                bn = name + "/bn"
                slope = 1.0 / np.sqrt(read(bn, "moving_variance") + 1.0e-4)
                bias = read(bn, "beta") - read(bn, "moving_mean") * slope
                depth = layer == "depthwise_conv"
                kernel = read(name, "depthwise_kernel" if depth else "kernel")
                kernel = (
                    kernel.transpose((2, 3, 0, 1) if depth else (3, 2, 0, 1))
                    * slope[:, None, None, None]
                )
                out = node(
                    "Conv",
                    name,
                    [
                        last,
                        weights(name + ".weight", kernel),
                        param(name + ".bias", bias),
                    ],
                    group=len(bias) if depth else 1,
                    auto_pad="SAME_UPPER",
                    strides=[step] * 2,
                )
                last = node("Relu", name + "/relu", [out])
        pool = node("GlobalAveragePool", "pooled", [last])
        flat = node("Flatten", "embeddings", [pool])
        dense = node(
            "Gemm",
            "logits",
            [
                flat,
                param("head", read("logits", "kernel")[:, CLASSES]),
                param("bias", read("logits", "bias")[CLASSES]),
            ],
        )
        node("Sigmoid", "probability", [dense])
    graph = helper.make_graph(
        operators,
        "YAMNet v1, selected audio events",
        [helper.make_tensor_value_info("patches", TensorProto.FLOAT, ["N", 1, 96, 64])],
        [
            helper.make_tensor_value_info(
                "probability", TensorProto.FLOAT, ["N", len(CLASSES)]
            )
        ],
        parameters,
    )
    model = helper.make_model(
        graph, opset_imports=[helper.make_opsetid("", 17)], ir_version=9
    )
    checker.check_model(model)
    save(model, output)


if __name__ == "__main__":
    target = (
        Path(__file__).resolve().parents[2]
        / "apps/desktop/public/pitch/yamnet-v1-int8.onnx"
    )
    export(Path(sys.argv[1]), target)
    print(
        target.name,
        target.stat().st_size,
        hashlib.sha256(target.read_bytes()).hexdigest(),
    )
