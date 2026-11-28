#!/bin/zsh
# Builds release/Bow-darwin-<arch>/Bow.app: our compiled code, the icon (build/icon.icns) and
# the Info.plist entries that let macOS use it as the default browser and explain its questions (build/extend-info.plist),
# and Electron's executables with build UUIDs of their own (tools/build-uuids.mjs). The app is signed
# ad hoc, which is enough to run it on this Mac. Before either signature it gets castLabs' production Widevine
# signature (tools/package-mac.mjs, castLabs EVS). With BOW_SIGN_IDENTITY set (tools/release-mac.sh does that) it is
# signed with that certificate instead, with the hardened runtime and Chromium's entitlements for each helper
# (@electron/osx-sign's defaults: JIT, camera, microphone, location; the plain Bow Helper also may load Google's
# Widevine module), as notarization needs, and marked as a build that updates itself (BowUpdatesFromGitHub in
# Info.plist). Of node_modules only the
# runtime dependencies go in: electron-chrome-extensions and its debug → ms (everything else in package.json is a dev
# tool).
# The bundle id keeps the app's first name (Sidebar Browser): macOS ties the default browser and website permissions
# to it. The data folder keeps that name too (main.ts keepDataFolder).
# usage: npm run package
set -e
cd "$(dirname "$0")/.."
architecture="$(uname -m)"
[[ "$architecture" == "x86_64" ]] && architecture="x64"
npm run build
# Electron's own install already downloaded and checked this zip; reusing it keeps packaging working offline (the
# packager would otherwise fetch the checksum file from GitHub on every run).
electron_version="$(node -p 'require("electron/package.json").version')"
cached_zip="$(find "$HOME/Library/Caches/electron" -name "electron-v${electron_version}-darwin-${architecture}.zip" 2>/dev/null | head -1)"
zip_options=()
[[ -n "$cached_zip" ]] && zip_options=(--electron-zip-dir="$(dirname "$cached_zip")")
extend_info="build/extend-info.plist"
if [[ -n "$BOW_SIGN_IDENTITY" ]]; then
  # Only a release build updates itself from GitHub (src/main/appUpdates.ts reads this key): an ad-hoc build would
  # download every release and have each one refused, because it accepts only its own signature.
  release_info_folder="$(mktemp -d)"
  extend_info="$release_info_folder/extend-info.plist"
  cp build/extend-info.plist "$extend_info"
  plutil -insert BowUpdatesFromGitHub -bool YES "$extend_info"
fi
# A temporary folder of its own: two packaging runs at once shared the packager's default one, and one cleaned it up
# while the other was signing (2026-10-28, a release build failed with "No such file or directory"). (The command line
# read --tmpdir=<folder> as "no temporary folder"; tools/package-mac.mjs passes the folder itself.)
packager_tmpdir="$(mktemp -d)"
# The packager runs from a script, not its command line, for two steps in between: Electron's executables get build
# UUIDs of their own before they are renamed (tools/build-uuids.mjs, for macOS's Local Network privacy), and castLabs'
# production Widevine signature comes before Apple's. The options, ignore patterns included, are in
# tools/package-mac.mjs; the signing identity comes from BOW_SIGN_IDENTITY.
node tools/package-mac.mjs "${zip_options[@]}" \
  --tmpdir="$packager_tmpdir" \
  --arch="$architecture" \
  --extend-info="$extend_info"
rm -rf "$packager_tmpdir"
app_path="release/Bow-darwin-$architecture/Bow.app"
[[ -z "$BOW_SIGN_IDENTITY" ]] && codesign --force --deep --sign - "$app_path"
echo "Built $app_path"
