"""仅打包当前项目的 C++ 引擎、系统文件选择器、许可和使用说明。"""

import argparse
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parent
SOURCES = [ROOT / 'src' / (name + '.cpp') for name in ('main', 'pitch', 'phrase')]


def run(*cmd, cwd=None):
    subprocess.run(cmd, check=True, cwd=cwd)


def macos(package):
    app = package / 'NoteSprout.app'
    contents = app / 'Contents'
    engine = contents / 'Helpers' / 'notesprout'
    launcher = contents / 'MacOS' / 'NoteSprout'
    engine.parent.mkdir(parents=True)
    launcher.parent.mkdir()
    flags = ['-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=12.0', '-O2']
    run('clang++', '-std=c++17', *flags, *SOURCES, '-o', engine)
    run('clang', '-fobjc-arc', *flags, ROOT / 'macos/main.m', '-framework', 'Cocoa',
        '-framework', 'UniformTypeIdentifiers', '-o', launcher)
    for binary in (engine, launcher):
        run('lipo', binary, '-verify_arch', 'arm64', 'x86_64')
    with (contents / 'Info.plist').open('wb') as file:
        plistlib.dump({
            'CFBundleName': 'NoteSprout',
            'CFBundleDisplayName': '音芽',
            'CFBundleIdentifier': 'io.github.a244885878.notesprout.native',
            'CFBundleVersion': '1',
            'CFBundleExecutable': launcher.name,
            'CFBundlePackageType': 'APPL',
            'LSMinimumSystemVersion': '12.0',
            'NSHighResolutionCapable': True,
            'CFBundleDocumentTypes': [{
                'CFBundleTypeName': '音芽任务',
                'CFBundleTypeRole': 'Viewer',
                'CFBundleTypeExtensions': ['nsjob'],
            }],
        }, file)
    # 本地临时签名仅保证通用二进制的完整性，不能代替开发者签名和公证。
    for path in (engine, app):
        run('codesign', '--force', '--sign', '-', path)
    run('codesign', '--verify', '--deep', '--strict', app)
    run(engine, '--self-test')
    return 'macOS'


def windows(package):
    engine = package / 'bin' / 'notesprout.exe'
    engine.parent.mkdir()
    finder = Path(os.environ['ProgramFiles(x86)']) / 'Microsoft Visual Studio/Installer/vswhere.exe'
    install = subprocess.check_output([
        finder, '-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
        '-property', 'installationPath', '-utf8',
    ], encoding='utf-8').strip()
    if not install:
        raise RuntimeError('未找到 Visual Studio C++ 生成工具。')
    env = Path(install) / 'VC/Auxiliary/Build/vcvars64.bat'
    # 批处理只包含固定命令。所有可变路径经环境变量传入，编译产物留在临时目录。
    build = package.parent / 'compile.cmd'
    build.write_text(
        '@echo off\ncall "%NS_VCVARS%" || exit /b 1\n'
        'cl /nologo /std:c++17 /O2 /EHsc /MT /utf-8 /DNOMINMAX '
        '"%NS_SRC%\\main.cpp" "%NS_SRC%\\pitch.cpp" "%NS_SRC%\\phrase.cpp" '
        '/Fe:"%NS_OUT%"\nexit /b %errorlevel%\n', encoding='ascii')
    subprocess.run(['cmd.exe', '/d', '/c', build.name], cwd=build.parent, check=True,
                   env={**os.environ, 'NS_VCVARS': str(env), 'NS_SRC': str(ROOT / 'src'), 'NS_OUT': str(engine)})
    compiler = Path(os.environ['WINDIR']) / 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    run(compiler, '/nologo', '/target:winexe', '/platform:x64', '/codepage:65001',
        '/reference:System.Windows.Forms.dll', '/out:' + str(package / 'NoteSprout.exe'),
        ROOT / 'package.cs', cwd=package.parent)
    run(engine, '--self-test')
    return 'Windows-x64'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path, help='公开下载文件的输出目录')
    out = parser.parse_args().output.resolve()
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as stage:
        package = Path(stage) / 'NoteSprout'
        package.mkdir()
        if sys.platform == 'darwin':
            target = macos(package)
        elif sys.platform == 'win32':
            target = windows(package)
        else:
            parser.error('仅支持 macOS 和 Windows 打包，请参考说明编译命令行版。')
        shutil.copyfile(ROOT.parent / 'LICENSE', package / 'LICENSE.txt')
        shutil.copyfile(ROOT / '下载与使用.md', package / '使用说明.txt')
        archive = out / ('NoteSprout-Native-' + target + '.zip')
        with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as zipped:
            for file in sorted(package.rglob('*')):
                if file.is_file():
                    zipped.write(file, file.relative_to(stage))
        print(archive)


if __name__ == '__main__':
    main()
