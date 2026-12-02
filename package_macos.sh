#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")"
nsh_cli=${NSH_BIN:-nsh}
if ! command -v "$nsh_cli" >/dev/null && [[ -z ${NSH_BIN:-} ]]; then
  nsh_cli="$HOME/.nsh/bin/nsh"
fi

export MACOSX_DEPLOYMENT_TARGET=14.0
output="${1:-.nsh/out}"
arch="${2:-$(uname -m)}"
identity="${NOOK_SIGN_IDENTITY:--}"
mkdir -p "$output"
stage="$(mktemp -d "$output/.package.XXXXXX")"
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/icon"

xcrun actool --compile "$stage/icon" \
  --platform macosx --target-device mac \
  --minimum-deployment-target "$MACOSX_DEPLOYMENT_TARGET" \
  --app-icon Nook --output-partial-info-plist "$stage/icon.plist" \
  assets/Nook.icon

"$nsh_cli" package --target macos --arch "$arch" --out "$stage" --sign "$identity"

app="$stage/Nook.app"
plist="$app/Contents/Info.plist"
resources="$app/Contents/Resources"
cp "$stage/icon/Assets.car" "$stage/icon/Nook.icns" "$resources/"
for key in CFBundleIconName CFBundleIconFile; do
  value="$(plutil -extract "$key" raw "$stage/icon.plist")"
  plutil -replace "$key" -string "$value" "$plist"
done
rm -f "$resources/AppIcon.icns"

# Remove local symbols from the release executable before the final signature.
executable="$(plutil -extract CFBundleExecutable raw "$plist")"
/usr/bin/strip -x "$app/Contents/MacOS/$executable"

# Refresh the signature after changing the executable and bundle resources.
signing=(--timestamp=none)
if [[ "$identity" != "-" ]]; then
  signing=(--timestamp)
fi
codesign --force --sign "$identity" "${signing[@]}" \
  --preserve-metadata=entitlements,flags,runtime "$app"
codesign --verify --deep --strict "$app"

rm -rf "$output/Nook.app"
mv "$app" "$output/Nook.app"
echo "Packaged $output/Nook.app"
