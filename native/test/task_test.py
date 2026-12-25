"""在解包后的工具上验证任务交接。只生成短测试音，所有产物仅在临时目录。"""
import hashlib
import json
import math
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import zipfile


def verify(engine, folder):
    def call(path):
        return subprocess.run([engine, path], capture_output=True, timeout=20, encoding='utf-8')

    job = folder / '合成 测试.nsjob'
    source = hashlib.sha256(b'audio').hexdigest()
    score = hashlib.sha256(b'score').hexdigest()
    header = f'NOTESPROUT-1\n{source}\n{score}\n4 22050\n'.encode()
    notes = (b'0 200 60 70 -3000\n230 410 61 70 -2200\n'
             b'450 630 60 70 -2500\n660 870 60 70 -2500\n')
    # 头两个音之间持续发声。第二处是真正停顿，最后一处为同键重击。
    pcm = b''.join(struct.pack('<h', 0 if 0.41 < i / 22050 < 0.45
                               else round(7000 * math.sin(2 * math.pi * i * 261.63 / 22050)))
                   for i in range(22050))
    job.write_bytes(header + notes + pcm)
    first = call(job)
    assert first.returncode == 0, first.stderr
    path = Path(first.stdout.strip())
    assert path == job.with_suffix('.nsresult')
    result = json.loads(path.read_text(encoding='utf-8'))
    assert set(result) == {'source', 'score', 'notes', 'version'}
    assert result['source'] == source and result['score'] == score and result['version'] == 1
    a, b, c, d = result['notes']
    assert a[2] == 230 and a[1] > 70 and b[1] < 70
    assert [b[2], c[2], d[2]] == [410, 630, 870]
    original = path.read_bytes()
    path.write_bytes(b'keep')
    second = call(job)
    assert second.returncode == 0 and path.read_bytes() == b'keep'
    assert Path(second.stdout.strip()).read_bytes() == original
    for malformed in (header + notes + pcm[:-1], header + notes + pcm + b'!',
                      header.replace(b'4 22050', b'99999999 22050') + notes + pcm,
                      header + notes.replace(b'230', b'199') + pcm,
                      header + notes.replace(b'-3000', b'100') + pcm,
                      header.replace(source.encode(), b'"' * 64) + notes + pcm,
                      b'x' * 3000):
        job.write_bytes(malformed)
        failed = call(job)
        assert failed.returncode != 0 and failed.stderr and not failed.stdout
    assert len(list(folder.glob('*.nsresult'))) == 2


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as tmp:
        directory = Path(tmp).resolve()
        package = Path(sys.argv[1]).resolve()
        if package.suffix == '.zip':
            with zipfile.ZipFile(package) as archive:
                engines = [p for p in archive.namelist()
                           if p.endswith('/notesprout') or p.endswith('/notesprout.exe')]
                assert len(engines) == 1
                package = Path(archive.extract(engines[0], directory))
                package.chmod(0o700)
        verify(package, directory)
        print('native task checks passed')
