#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")"
nsh_cli=${NSH_BIN:-nsh}
if ! command -v "$nsh_cli" >/dev/null && [[ -z ${NSH_BIN:-} ]]; then
  nsh_cli="$HOME/.nsh/bin/nsh"
fi
if [[ $("$nsh_cli" --version) != "nsh 0.7.2 ("* ]]; then
  echo "Nook requires NSH 0.7.2." >&2
  exit 1
fi

export MACOSX_DEPLOYMENT_TARGET=14.0
output="${NOOK_RELEASE_DIR:-release/nsh}"
mkdir -p "$output"
output="$(cd "$output" && pwd)"
stage="$(mktemp -d "$output/.build.XXXXXX")"
trap 'rm -rf "$stage"' EXIT

build() {
  local arch="$1" app executable
  local -a signing=()
  if [[ -n ${NOOK_SIGN_IDENTITY:-} ]]; then
    signing=(--sign "$NOOK_SIGN_IDENTITY")
  fi

  "$nsh_cli" package --target macos --arch "$arch" --out "$stage/$arch" ${signing[@]+"${signing[@]}"}
  app="$stage/$arch/Nook.app"
  executable="$(/usr/libexec/PlistBuddy -c 'Print CFBundleExecutable' "$app/Contents/Info.plist")"
  [[ "$(lipo -archs "$app/Contents/MacOS/$executable")" == "$arch" ]]
  codesign --verify --deep --strict "$app"

  create-dmg \
    --volname "Nook" \
    --background "pic/bg.svg" \
    --window-pos 400 200 \
    --window-size 660 400 \
    --icon-size 100 \
    --icon "Nook.app" 160 185 \
    --hide-extension "Nook.app" \
    --app-drop-link 500 185 \
    "$stage/Nook-$arch.dmg" \
    "$stage/$arch"
  mv -f "$stage/Nook-$arch.dmg" "$output/Nook-$arch.dmg"
}

if [[ $# -eq 0 ]]; then
  set -- arm64 x86_64
fi
for arch in "$@"; do
  case "$arch" in
    arm64|x86_64) build "$arch" ;;
    *) echo "Unsupported macOS architecture: $arch" >&2; exit 1 ;;
  esac
done

echo "Disk images are in $output"
