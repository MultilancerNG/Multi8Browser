#!/usr/bin/env python3
"""Stage the x64 Windows runtime from a locked checkout and verified Node archive."""
import argparse
import hashlib
import shutil
import subprocess
import tempfile
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
VERSION = '24.22.3'
BASENAME = f'node-v{VERSION}-win-x64'
# From the signed Node release manifest (signer 5BE8A3F6C8A5C01D106C0AD820B1A390B168D356).
SHA256 = 'e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f'


def stage(destination, archive):
    if destination.exists():
        raise SystemExit('Choose a new, empty destination path.')
    destination.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(['npm', 'run', 'build'], cwd=ROOT, check=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as temporary:
        work = Path(temporary)
        payload = work / 'runtime'
        payload.mkdir()
        if archive is None:
            archive = work / f'{BASENAME}.zip'
            subprocess.run(['curl', '--proto', '=https', '--proto-redir', '=https', '--fail',
                            '--location', '--retry', '2', '--output', str(archive),
                            f'https://nodejs.org/dist/v{VERSION}/{BASENAME}.zip'], check=True)
        with archive.open('rb') as source:
            digest = hashlib.file_digest(source, 'sha256').hexdigest()
        if digest != SHA256:
            raise SystemExit('The Windows Node archive does not match the pinned SHA-256.')
        with ZipFile(archive) as package:
            for name, output in [('node.exe', 'node.exe'), ('LICENSE', 'Node-LICENSE.txt')]:
                with package.open(f'{BASENAME}/{name}') as source, (payload / output).open('wb') as target:
                    shutil.copyfileobj(source, target)
        for name in ['package.json', 'package-lock.json']:
            shutil.copyfile(ROOT / name, payload / name)
        subprocess.run(['npm', 'ci', '--os=win32', '--cpu=x64', '--omit=dev', '--ignore-scripts',
                        '--no-bin-links', '--no-fund', '--no-audit'], cwd=payload, check=True)
        for directory in ['server', 'dist']:
            shutil.copytree(ROOT / directory, payload / directory)
        shutil.copyfile(ROOT / 'clients/windows/Start-TeamHost.ps1', payload / 'Start-TeamHost.ps1')
        licenses = payload / 'ui-licenses'
        licenses.mkdir()
        for module in ['react', 'react-dom', 'scheduler', 'lucide-react', '@fontsource-variable/inter', 'vite']:
            license_name = 'LICENSE.md' if module == 'vite' else 'LICENSE'
            shutil.copyfile(ROOT / 'node_modules' / module / license_name,
                            licenses / (module.replace('/', '-').strip('@') + '.txt'))
        payload.rename(destination)
    print(f'Windows runtime staged in {destination}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('destination', type=Path)
    parser.add_argument('--node-archive', type=Path, help='Use an existing matching release zip')
    options = parser.parse_args()
    stage(options.destination.resolve(), options.node_archive)
