# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["torch==2.10.0", "onnx==1.20.1", "numpy==2.6.0"]
# ///
"""离线重建桌面端的音符边界检测模型。构建和使用客户端都不依赖 Python。

uv run --no-cache tools/models/prepare-syllables.py /path/to/model.pt
只接受原项目发布的固定检查点。模型定义按原作的 MIT 许可改写，
原始来源、署名和许可见 apps/desktop/electron/models/syllables-LICENSE.txt。
"""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import sys

import numpy as np
import onnx
from onnx import helper, numpy_helper
import torch
from torch import nn


class Features(nn.Module):
    def __init__(self, bands, width, dilation=1):
        super().__init__()
        a, b = width // 16, width // 8
        self.cnn = nn.Sequential(
            nn.Conv2d(1, a, 3, padding=(dilation, 1), dilation=(dilation, 1)),
            nn.BatchNorm2d(a), nn.ReLU(),
            nn.Conv2d(a, a, 3, padding=1), nn.BatchNorm2d(a), nn.ReLU(),
            nn.MaxPool2d((1, 2)), nn.Dropout(.25),
            nn.Conv2d(a, b, 3, padding=1), nn.BatchNorm2d(b), nn.ReLU(),
            nn.MaxPool2d((1, 2)), nn.Dropout(.25),
        )
        self.fc = nn.Sequential(nn.Linear(b * (bands // 4), width), nn.Dropout(.5))

    def forward(self, x):
        return self.fc(self.cnn(x).transpose(1, 2).flatten(-2))


class Context(nn.Module):
    def __init__(self, width, out):
        super().__init__()
        self.rnn = nn.LSTM(width, out // 2, batch_first=True, bidirectional=True)

    def forward(self, x):
        return self.rnn(x)[0]


class Speech(nn.Module):
    def __init__(self):
        super().__init__()
        self.conv_stack = Features(80, 1024)
        self.rnn = Context(1024, 1024)
        self.fc = nn.Linear(1024, 39)

    def forward(self, x):
        return self.fc(self.rnn(self.conv_stack(x)))


class Boundaries(nn.Module):
    def __init__(self):
        super().__init__()
        self.lang_model = Speech()
        self.pitch_conv_stack = Features(80, 768, 2)
        self.lang_conv_stack = Features(38, 768, 2)
        self.pitch_rnn = Context(768, 768)
        self.lang_rnn = Context(768, 768)
        self.combined_rnn = Context(1536, 768)
        self.combined_fc = nn.Linear(768, 3)

    def forward(self, mel):
        audio = mel.unsqueeze(1)
        speech = self.lang_model(audio)
        language = self.lang_rnn(self.lang_conv_stack(speech.unsqueeze(1)))
        pitch = self.pitch_rnn(self.pitch_conv_stack(audio))
        features = self.combined_rnn(torch.cat((pitch, language), dim=-1))
        return torch.sigmoid(self.combined_fc(features))


def expose_speech(model):
    graph = model.graph
    # 复用已有的音素分支，保留原检测图和权重。
    logits = next(node.output[0] for node in graph.node if node.name == '/lang_model/fc/Add')
    graph.node.append(helper.make_node('Softmax', [logits], ['phones'], axis=-1))
    graph.output.append(helper.make_tensor_value_info('phones', onnx.TensorProto.FLOAT, [1, 'T', 39]))
    onnx.checker.check_model(model)
    return model


def compact(model):
    # 按输出通道量化大矩阵。保留小张量精度，沿用现有离线推理运行时。
    graph = model.graph
    values, steps = [], []
    for init in graph.initializer:
        v = numpy_helper.to_array(init)
        if v.size < 5000 or init.data_type != onnx.TensorProto.FLOAT:
            values.append(init)
            continue
        name = init.name
        axis = 1 if v.ndim in (2, 3) else 0
        axes = tuple(i for i in range(v.ndim) if i != axis)
        scale = np.maximum(np.max(np.abs(v), axis=axes) / 127, 1e-9)
        shape = [1] * v.ndim
        shape[axis] = -1
        weights = np.rint(v / scale.reshape(shape)).clip(-127, 127).astype('i1')
        inputs = [name + suffix for suffix in ('.q', '.s', '.z')]
        for data, key in zip((weights, scale, np.zeros_like(scale, dtype='i1')), inputs):
            values.append(numpy_helper.from_array(data, key))
        steps.append(helper.make_node('DequantizeLinear', inputs, [name], axis=axis))
    del graph.initializer[:]
    graph.initializer.extend(values)
    steps.extend(graph.node)
    del graph.node[:]
    graph.node.extend(steps)
    model.producer_name = 'NoteSprout'
    model.producer_version = '1'
    return expose_speech(model).SerializeToString()


def convert(path):
    data = path.read_bytes()
    if sha256(data).hexdigest() != 'e56d1c7438f10afb61bbfe54a856a0355d4556fca6038dc67567fe68930ade17':
        raise ValueError('音符检测模型版本不符')
    state = torch.load(BytesIO(data), map_location='cpu', weights_only=True)['model_state_dict']
    net = Boundaries()
    # 梅尔频谱由客户端计算，两条分支共享同一份输入。
    net.load_state_dict({k: v for k, v in state.items() if 'feat' not in k})
    net.eval()
    exported = BytesIO()
    torch.onnx.export(net, torch.ones(1, 500, 80), exported,
                      input_names=['mel'], output_names=['evidence'],
                      dynamic_axes={'mel': {1: 'T'}, 'evidence': {1: 'T'}},
                      opset_version=17, dynamo=False, do_constant_folding=True)
    return compact(onnx.load_model_from_string(exported.getvalue()))


if __name__ == '__main__':
    result = convert(Path(sys.argv[1]))
    output = Path(__file__).resolve().parents[2] / 'apps/desktop/electron/models/syllables.onnx'
    output.write_bytes(result)
    print(sha256(result).hexdigest(), output.name)
