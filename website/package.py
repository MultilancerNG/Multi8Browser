#!/usr/bin/env python3
"""Assemble the static download site from its public files and pinned releases."""
import argparse
import hashlib
import os
import re
import shutil
import stat
import tempfile
import zipfile
from pathlib import Path

SITE = Path(__file__).resolve().parent
REPO = SITE.parent
PUBLIC_FILES = ("index.html", "guide.html", "styles.css", "guide.css", "site.js")
BUNDLE = "Multi8Browser-website"
RELEASE_SHA256 = {
    "Multi8Browser-Setup.exe": "31e8f7c6edf0a2fccf5b55366fe85e7ee76c99c4855483e1bcd35bd13fed1ab6",
    "Multi8Browser.apk": "b3585c8d63873897145cd9adae269c90fc2731324e800b8c969e2ef42dd14f18",
}
CHECKSUM_PATH = "downloads/Multi8Browser-SHA256.txt"
# A prior generated site included this release. Accept its exact published copy
# during replacement, while leaving the original release input untouched.
RETIRED_OUTPUTS = {
    "downloads/Multi8Browser-source.zip": "cf0a8868c5befa8bddf2aebe3ae36eae9ff2ea8480a8016b252504afb2b975bb",
}
ASSET_PATH = re.compile(r"\bassets/[a-zA-Z0-9_.-]+(?:/[a-zA-Z0-9_.-]+)*")
ASSET_NOTICES = {"assets/Inter-LICENSE.txt"}
ASSET_TYPES = {".woff", ".woff2", ".webp", ".avif", ".png", ".jpeg", ".jpg", ".ico", ".svg", ".gif", ".mp4", ".vtt"}


def regular_file(root, relative):
    file = root / relative
    if file.resolve() != file or not file.is_file():
        raise ValueError(f"Missing or indirect file: {file}")
    return file


def public_sources(releases):
    sources = {name: regular_file(SITE, name) for name in PUBLIC_FILES}
    text = "\n".join(file.read_text(encoding="utf-8") for file in sources.values())
    for asset in sorted(set(ASSET_PATH.findall(text)) | ASSET_NOTICES):
        parts = Path(asset).parts
        if any(part.startswith(".") for part in parts) or (asset not in ASSET_NOTICES and Path(asset).suffix.lower() not in ASSET_TYPES):
            raise ValueError(f"Unsupported public asset path: {asset}")
        sources[asset] = regular_file(SITE, asset)
    allowed_downloads = {f"downloads/{name}" for name in RELEASE_SHA256} | {CHECKSUM_PATH}
    for target in re.findall(r"\bdownloads/[A-Za-z0-9_.-]+", text):
        if target not in allowed_downloads:
            raise ValueError(f"Unsupported download link: {target}")
    for name in RELEASE_SHA256:
        target = f"downloads/{name}"
        if target not in text:
            raise ValueError(f"The site has no reference to {target}")
        sources[target] = regular_file(releases, name)
    return sources


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def copy_verified(sources, stage):
    checksums = {}
    for name, source in sources.items():
        dest = stage / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, dest)
        dest.chmod(0o644)
        if name.startswith("downloads/"):
            actual = digest(dest)
            if actual != RELEASE_SHA256[dest.name]:
                raise ValueError(f"SHA-256 mismatch for {source.name}: {actual}")
            checksums[dest.name] = actual
    manifest = stage / CHECKSUM_PATH
    content = "".join(f"{checksums[name]}  {name}\n" for name in sorted(checksums))
    manifest.write_text(content, encoding="ascii", newline="\n")
    manifest.chmod(0o644)


def write_zip(stage, sources, target):
    # Fixed ZIP metadata also makes the archive independent of checkout mtimes.
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_STORED) as archive:
        for name in sorted(sources):
            entry = zipfile.ZipInfo(name, date_time=(2000, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = (stat.S_IFREG | 0o644) << 16
            with (stage / name).open("rb") as src, archive.open(entry, "w") as out:
                shutil.copyfileobj(src, out)


def bundle(releases, output_parent, archive_parent):
    releases = releases.resolve()
    folder = output_parent.resolve() / BUNDLE
    archive = archive_parent.resolve() / (BUNDLE + ".zip")
    if folder.is_symlink() or archive.is_symlink():
        raise ValueError("Use ordinary filesystem paths for generated outputs.")
    if any(p.is_relative_to(REPO) or REPO.is_relative_to(p) for p in (folder, archive)):
        raise ValueError("Choose output locations outside the source checkout.")
    if releases.is_relative_to(folder) or archive.is_relative_to(folder):
        raise ValueError("Keep release inputs and the resulting ZIP outside the generated folder.")
    sources = public_sources(releases)
    outputs = set(sources) | {CHECKSUM_PATH}
    if folder.exists():
        if not folder.is_dir():
            raise ValueError(f"Expected a generated directory at {folder}")
        for item in folder.rglob("*"):
            name = item.relative_to(folder).as_posix()
            if item.is_dir() and not item.is_symlink():
                continue
            if item.is_file() and not item.is_symlink():
                if name in outputs or (name in RETIRED_OUTPUTS and digest(item) == RETIRED_OUTPUTS[name]):
                    continue
            raise ValueError(f"Unexpected existing output: {item}. Move it before rebuilding.")
    folder.parent.mkdir(parents=True, exist_ok=True)
    archive.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=folder.parent) as work, tempfile.TemporaryDirectory(dir=archive.parent) as zip_work:
        work = Path(work)
        stage = work / "site"
        stage.mkdir()
        copy_verified(sources, stage)
        staged_zip = Path(zip_work) / archive.name
        write_zip(stage, outputs, staged_zip)
        stage.chmod(0o755)
        for item in stage.rglob("*"):
            if item.is_dir():
                item.chmod(0o755)
        staged_zip.chmod(0o644)
        previous = work / "previous"
        if folder.exists():
            folder.rename(previous)
        try:
            stage.rename(folder)
            os.replace(staged_zip, archive)
        except OSError:
            if folder.is_dir():
                folder.rename(stage)
            if previous.exists():
                previous.rename(folder)
            raise
    print(f"Static website: {folder}\nDistribution ZIP: {archive}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--releases", type=Path, default=Path("/workspace/shared/downloads"))
    parser.add_argument("--output-parent", type=Path, default=Path("/workspace/shared"))
    parser.add_argument("--archive-parent", type=Path, help="Defaults to --releases.")
    args = parser.parse_args()
    try:
        bundle(args.releases, args.output_parent, args.archive_parent or args.releases)
    except (OSError, ValueError) as error:
        parser.exit(1, f"Packaging failed: {error}\n")
