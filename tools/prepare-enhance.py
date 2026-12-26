"""用 Zig 0.14.1 官方工具包重建音芽增强模块。--check 仅用 Python 标准库。"""

import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parents[1]
WASM = ROOT / 'apps/desktop/src/assets/Enhance.wasm'
NOTICE = ROOT / 'apps/desktop/public/Enhance-LICENSE.txt'
VERSION = '0.14.1'
FLAGS = (
    'c++', '-target', 'wasm32-wasi', '-std=c++17', '-O3', '-ffp-contract=off',
    '-fno-exceptions', '-fno-rtti', '-mexec-model=reactor', '-DNDEBUG', '-Wl,--strip-all',
)
SOURCES = ('native/src/wasm.cpp', 'native/src/pitch.cpp', 'native/src/phrase.cpp')
MARKER = '\n\n=== Enhance.wasm · SHA-256 ===\n'


def text(path):
    # 按 LF 记录源码，避免 Windows 自动转换换行符导致误报。
    return path.read_text(encoding='utf-8')


def license_text(lib):
    wasi = lib / 'libc/wasi'
    math = lib / 'libc/musl/src/math'
    sections = [
        ('NoteSprout', ROOT / 'LICENSE'),
        (f'Zig {VERSION}', lib.parent / 'LICENSE'),
        ('wasi-libc', wasi / 'LICENSE'),
        ('wasi-libc · Apache-2.0 WITH LLVM-exception', wasi / 'LICENSE-APACHE-LLVM'),
        ('wasi-libc · Apache-2.0', wasi / 'LICENSE-APACHE'),
        ('wasi-libc · MIT', wasi / 'LICENSE-MIT'),
        ('cloudlibc', wasi / 'libc-bottom-half/cloudlibc/LICENSE'),
        ('musl', wasi / 'libc-top-half/musl/COPYRIGHT'),
        ('libc++', lib / 'libcxx/LICENSE.TXT'),
        ('libc++abi', lib / 'libcxxabi/LICENSE.TXT'),
    ]
    parts = []
    for name, path in sections:
        parts.append(f'=== {name} ===\n\n' + text(path).strip('\n'))
    # wasi-libc 采用 emmalloc 的 MIT 许可。保留分配器、数学函数各自的源文件声明。
    for name, path in (
        ('emmalloc · MIT', wasi / 'emmalloc/emmalloc.c'),
        ('musl · exp / exp2 / log2 · MIT', math / 'exp.c'),
        ('musl · cos', math / 'cos.c'),
        ('musl · log10 / __sin / __cos / __rem_pio2', math / 'log10.c'),
    ):
        blocks = re.findall(r'/\*(.*?)\*/', text(path), re.S)
        notice = next(block for block in blocks if 'Copyright' in block)
        if 'emmalloc' in name:
            notice = notice.split('\n *\n', 1)[0]
        lines = re.sub(r'^ *\* ?', '', notice, flags=re.M).strip()
        parts.append(f'=== {name} ===\n\n{lines}')
    return '\n'.join(line.rstrip() for line in '\n\n'.join(parts).splitlines())


def record(wasm, notices):
    if not wasm.startswith(b'\0asm\x01\0\0\0'):
        raise SystemExit('Enhance.wasm 文件格式有误。')
    headers = sorted((ROOT / 'native/src').rglob('*.hpp'))
    inputs = [Path(__file__).resolve(), ROOT / 'LICENSE', *(ROOT / p for p in SOURCES), *headers]
    lines = [f'Zig {VERSION}  {" ".join(FLAGS)}', '']
    for path in inputs:
        digest = sha256(text(path).encode()).hexdigest()
        lines.append(f'{digest}  {path.relative_to(ROOT).as_posix()}')
    lines.append(f'{sha256(wasm).hexdigest()}  {WASM.relative_to(ROOT).as_posix()}')
    lines.append(f'{sha256(notices.encode()).hexdigest()}  Enhance-LICENSE.txt (above)')
    return '\n'.join(lines) + '\n'


def check():
    if WASM.is_file() and NOTICE.is_file():
        notices, marker, summary = text(NOTICE).rpartition(MARKER)
        if marker and notices and summary == record(WASM.read_bytes(), notices):
            print('Enhance.wasm 与源码、构建脚本和许可记录一致。')
            return
    raise SystemExit(f'增强模块缺失或已过期，请用 Zig {VERSION} 运行 python3 tools/prepare-enhance.py。')


def build(compiler):
    zig = shutil.which(compiler)
    if not zig:
        raise SystemExit(f'请用 --zig 指定 Zig {VERSION} 可执行文件。')
    zig = str(Path(zig).resolve())
    env = json.loads(subprocess.check_output([zig, 'env'], cwd=ROOT))
    if env['version'] != VERSION:
        raise SystemExit(f'请使用 Zig {VERSION} 官方工具包。')
    notices = license_text(ROOT / env['lib_dir'])
    with tempfile.TemporaryDirectory() as folder:
        output = Path(folder) / WASM.name
        subprocess.run([zig, *FLAGS, *SOURCES, '-o', output], cwd=ROOT, check=True)
        wasm = output.read_bytes()
    summary = record(wasm, notices)
    WASM.write_bytes(wasm)
    NOTICE.write_bytes((notices + MARKER + summary).encode())


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='只检查当前仓库的构建输入和产物')
    parser.add_argument('--zig', default=os.environ.get('ZIG', 'zig'), help='Zig 可执行文件路径')
    args = parser.parse_args()
    try:
        if not args.check:
            build(args.zig)
        check()
    except OSError as error:
        raise SystemExit(f'无法读取或写入构建文件，请检查仓库及 Zig 工具包。{error}') from error
