#!/usr/bin/env python3
"""Stage an allowlisted Workers deployment using the assembled public website."""
import argparse
import hashlib
import runpy
from types import SimpleNamespace
import json
import os
from pathlib import Path
import shutil
import tempfile
import zipfile

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
SETUP = 'Multi8Browser-Setup.exe'
APK = 'Multi8Browser.apk'
CHUNK = 8 * 1024 * 1024
LIMIT = 25 * 1024 * 1024
def site_config():
    return SimpleNamespace(**runpy.run_path(str(HERE.parent / 'package.py')))

def safe_file(site, name):
    file = site / name
    if file.resolve() != file or not file.is_file():
        raise ValueError(f'Missing or indirect public file: {name}')
    return file

def build(site, stage):
    config = site_config()
    site = site.resolve(strict=True)
    if set(config.RELEASE_SHA256) != {SETUP, APK}:
        raise ValueError('Review the public installer allowlist before staging this release.')
    names = set(config.PUBLIC_FILES)
    if any(Path(n).name != n or Path(n).suffix not in {'.html','.css','.js'} for n in names):
        raise ValueError('Review the public page list before staging.')
    text = '\n'.join(safe_file(site, n).read_text() for n in names)
    for name in set(config.ASSET_PATH.findall(text)) | config.ASSET_NOTICES:
        if any(x.startswith('.') for x in Path(name).parts) or (name not in config.ASSET_NOTICES and Path(name).suffix.lower() not in config.ASSET_TYPES):
            raise ValueError(f'Unexpected public asset reference: {name}')
        names.add(name)
    names.update({'downloads/' + APK, config.CHECKSUM_PATH})
    public = stage / 'public'
    public.mkdir()
    for name in sorted(names):
        source = safe_file(site, name)
        if source.stat().st_size > LIMIT:
            raise ValueError(f'{name} exceeds the 25 MiB Workers Static Assets file limit.')
        dest = public / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, dest)
    with (public / 'downloads' / APK).open('rb') as src:
        if hashlib.file_digest(src, 'sha256').hexdigest() != config.RELEASE_SHA256[APK]:
            raise ValueError('Generated APK failed release checksum verification.')
    checksum = (public / config.CHECKSUM_PATH).read_text().splitlines()
    if sorted(checksum) != sorted(h + '  ' + name for name, h in config.RELEASE_SHA256.items()):
        raise ValueError('The public checksum file does not match the approved releases.')
    expected = config.RELEASE_SHA256[SETUP]
    folder = public / '_installer' / expected
    folder.mkdir(parents=True)
    start = 0
    sha = hashlib.sha256()
    parts = []
    with safe_file(site, 'downloads/' + SETUP).open('rb') as src:
        while data := src.read(CHUNK):
            part = folder / f'{len(parts):04}.bin'
            part.write_bytes(data)
            sha.update(data)
            parts.append({'path': '/' + part.relative_to(public).as_posix(), 'start': start, 'size': len(data)})
            start += len(data)
    if not parts or sha.hexdigest() != expected:
        raise ValueError('Generated Windows installer failed release checksum verification.')
    videos = []
    for name in sorted(n for n in names if n.lower().endswith('.mp4')):
        video = public / name
        size = video.stat().st_size
        if not size:
            raise ValueError(f'Empty video: {name}')
        with video.open('rb') as src:
            digest = hashlib.file_digest(src, 'sha256').hexdigest()
        videos.append({'path': '/' + name, 'size': size, 'sha256': digest,
                       'parts': [{'path': '/' + name, 'start': 0, 'size': size}]})
    manifest = {'videos': videos, 'publicPaths': ['/' + n for n in sorted(names)],
                'installer': {'path': '/downloads/' + SETUP, 'size': start, 'sha256': expected, 'parts': parts}}
    (stage / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    for name in ('worker.js', 'wrangler.jsonc'):
        shutil.copyfile(HERE / name, stage / name)

def package(site, output, archive):
    site = site.resolve(strict=True)
    output = output.absolute()
    if output.resolve() != output or output.is_relative_to(REPO) or output.is_relative_to(site):
        raise ValueError('Use an ordinary output directory outside the repository and generated website.')
    if output.exists() and (not output.is_dir() or any(output.iterdir())):
        raise ValueError('Choose a new or empty staging directory.')
    if archive:
        archive = archive.absolute()
        if archive.resolve() != archive or any(archive.is_relative_to(p) for p in (site, output, REPO)):
            raise ValueError('Place the deployment ZIP outside the website, staging folder and repository.')
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        stage = Path(tmp) / 'stage'
        stage.mkdir()
        build(site, stage)
        if output.exists():
            output.rmdir()
        stage.rename(output)
    if archive:
        archive.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=archive.parent) as tmp:
            target = Path(tmp) / 'deploy.zip'
            with zipfile.ZipFile(target, 'w', compression=zipfile.ZIP_STORED) as z:
                for file in sorted(p for p in output.rglob('*') if p.is_file()):
                    info = zipfile.ZipInfo(file.relative_to(output).as_posix(), (2000, 1, 1, 0, 0, 0))
                    info.external_attr = 0o100644 << 16
                    with file.open('rb') as src, z.open(info, 'w') as dst:
                        shutil.copyfileobj(src, dst)
            os.replace(target, archive)
    print(f'Cloudflare staging directory: {output}')
    if archive:
        print(f'Packaging complete: {archive}')

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--site', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--zip', type=Path)
    options = parser.parse_args()
    try:
        package(options.site, options.output, options.zip)
    except (ValueError, OSError) as error:
        parser.exit(1, f'Staging failed: {error}\n')
