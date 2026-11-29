#!/usr/bin/env bash
set -euo pipefail
if [[ $# != 2 ]]; then
  echo "Usage: build.sh STAGED_WINDOWS_RUNTIME OUTPUT_SETUP_EXE" >&2
  exit 2
fi
client_src=$(cd "$(dirname "$0")" && pwd)
runtime_dir=$(realpath "$1")
output_file=$(realpath -m "$2")
for required in node.exe package.json server/index.js dist/index.html node_modules/playwright-core/package.json; do
  test -f "$runtime_dir/$required" || { echo "Windows runtime is missing $required" >&2; exit 1; }
done
mkdir -p "$(dirname "$output_file")"
build_dir=$(mktemp -d)
trap 'rm -rf "$build_dir"' EXIT
cd "$client_src"
"${MAKENSIS:-makensis}" -V2 "-DCLIENT_OUT=$build_dir/Multi8Browser.exe" launcher.nsi
python3 - "$runtime_dir" "$build_dir/runtime-remove.nsh" <<'PY'
from pathlib import Path
import sys
root = Path(sys.argv[1])
entries = sorted(root.rglob('*'), key=lambda p: (-len(p.parts), str(p)))
with Path(sys.argv[2]).open('w', encoding='utf-8') as script:
    for file in entries:
        name = str(file.relative_to(root)).replace('\\', '/')
        if any(c in name for c in ('"', '\r','\n', ':')) or file.is_symlink():
            raise SystemExit('Unsupported Windows runtime entry: ' + name)
        rel = name.replace('$', '$$').replace('/', '\\')
        command = 'RMDir' if file.is_dir() else 'Delete'
        print(f'{command} "$INSTDIR\\runtime\\{rel}"', file=script)
PY
"${MAKENSIS:-makensis}" -V2 "-DRUNTIME_DIR=$runtime_dir" "-DCLIENT_EXE=$build_dir/Multi8Browser.exe" \
  "-DRUNTIME_DELETE=$build_dir/runtime-remove.nsh" "-DSETUP_OUT=$build_dir/Multi8Browser-Setup.exe" installer.nsi
cp "$build_dir/Multi8Browser-Setup.exe" "$output_file"
sha256sum "$output_file"
