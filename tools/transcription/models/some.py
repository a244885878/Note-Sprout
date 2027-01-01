"""离线使用固定版本 SOME 的模型、预处理和解码函数。源码和权重均由调用者提供。"""
from contextlib import contextmanager
from importlib.util import module_from_spec, spec_from_file_location
from io import BytesIO
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import torch
import yaml
from scipy.signal import resample_poly

from study.windows import check

WEIGHTS = "bc91b1afc3ae350bd70d36ec418c471baa65c94fbeeaa09d6e178cbcfca886ec"
SOURCE = "0c2a4720f04d802dab0d7b2ba7ed291ee191d74fcde1f8eee07f48e6d0f8b51f"
REVISION = "e523eef70777c1370199363de03eb37d66dce76e"


def use(path):
    spec = spec_from_file_location(path.stem, path)
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def prepare(root, source):
    # 只展开审阅过的推理文件。禁止从模型配置导入动态类名。
    with ZipFile(source) as archive:
        for name in (
            "modules/__init__.py", "modules/model/__init__.py",
            "modules/conform/__init__.py", "modules/attention/__init__.py",
            "modules/model/Gmidi_conform.py", "modules/conform/Gconform.py",
            "modules/conv/base_conv.py", "modules/attention/base_attention.py",
            "modules/rmvpe/spec.py", "utils/infer_utils.py",
        ):
            dest = root / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(archive.read(f"SOME-{REVISION}/{name}"))


@contextmanager
def load(weights, source):
    check(weights, WEIGHTS)
    check(source, SOURCE)
    torch.set_num_threads(1)
    torch.set_num_interop_threads(1)
    torch.manual_seed(0)
    with TemporaryDirectory(prefix="sprout-voice-") as work:
        root = Path(work)
        prepare(root, source)
        if "modules" in sys.modules:
            raise RuntimeError("请在独立 Python 进程中运行此实验")
        sys.path.insert(0, str(root))
        try:
            from modules.model.Gmidi_conform import midi_conforms
        finally:
            sys.path.pop(0)
        spectrum = use(root / "modules/rmvpe/spec.py")
        decode = use(root / "utils/infer_utils.py")
        with ZipFile(weights) as archive:
            prefix = "0119_continuous256_5spk/"
            cfg = yaml.safe_load(archive.read(prefix + "config.yaml"))
            net = midi_conforms(cfg)
            with BytesIO(archive.read(prefix + "model_ckpt_steps_100000_simplified.ckpt")) as data:
                state = torch.load(data, map_location="cpu", weights_only=True)["state_dict"]
            net.load_state_dict(
                {k[6:]: v for k, v in state.items() if k.startswith("model.")}, strict=True
            )
            net.eval()
            del state

        step = cfg["hop_size"] * 1000 / cfg["audio_sample_rate"]
        extract = spectrum.MelSpectrogram(
            n_mel_channels=cfg["units_dim"], sampling_rate=cfg["audio_sample_rate"],
            win_length=cfg["win_size"], hop_length=cfg["hop_size"],
            mel_fmin=cfg["fmin"], mel_fmax=cfg["fmax"],
        )

        @torch.inference_mode()
        def infer(pcm, origin):
            waveform = torch.from_numpy(resample_poly(pcm, 2, 1))[None]
            mel = extract(waveform).transpose(1, 2)
            # 与该版本的官方推理一致，不把其他待测模型的音高传入 SOME。
            zero = torch.zeros(mel.shape[:2], dtype=torch.float32)
            probs, bounds = net(x=mel, f0=zero, mask=torch.ones_like(zero, dtype=torch.bool), sig=True)
            frames = decode.decode_bounds_to_alignment(bounds)
            midi, rest = decode.decode_gaussian_blurred_probs(
                probs, cfg["midi_min"], cfg["midi_max"],
                cfg["midi_prob_deviation"], cfg["rest_threshold"],
            )
            pitch, length, voiced = decode.decode_note_sequence(frames, midi, ~rest)
            clock = 0
            notes = []
            for key, span, use_note in zip(pitch[0].tolist(), length[0].tolist(), voiced[0].tolist()):
                if use_note:
                    notes.append((origin + round(clock * step), origin + round((clock + span) * step), key))
                clock += span
            if abs(clock * step - len(pcm) / 22.05) > step + 0.1:
                raise ValueError("模型时长与输入不一致")
            return notes

        yield infer
