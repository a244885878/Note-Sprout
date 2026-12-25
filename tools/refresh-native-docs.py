"""复用同源码的原生包，仅更新应用外的使用说明，保留程序、签名及文件权限。"""

from copy import copy
from pathlib import Path
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]
GUIDE = 'NoteSprout/使用说明.txt'


def refresh(path, guide):
    updated = path.with_suffix('.tmp')
    with ZipFile(path) as old:
        names = old.namelist()
        if GUIDE not in names or len(set(names)) != len(names):
            raise ValueError('工具包缺少使用说明或含有重名文件')
        with ZipFile(updated, 'w') as new:
            for item in old.infolist():
                content = guide if item.filename == GUIDE else old.read(item)
                new.writestr(copy(item), content)
        with ZipFile(updated) as new:
            if names != new.namelist() or new.read(GUIDE) != guide:
                raise ValueError('工具包文件清单或说明不一致')
            for item in old.infolist():
                name = item.filename
                if (new.getinfo(name).external_attr != item.external_attr or
                        (name != GUIDE and old.read(name) != new.read(name))):
                    raise ValueError('工具包文件内容或权限变化')
    updated.replace(path)


if __name__ == '__main__':
    text = (ROOT / 'native/下载与使用.md').read_text(encoding='utf-8')
    refresh(Path('NoteSprout-Native-macOS.zip'), text.encode())
    refresh(Path('NoteSprout-Native-Windows-x64.zip'), text.replace('\n', '\r\n').encode())
