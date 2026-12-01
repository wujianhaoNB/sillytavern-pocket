#!/usr/bin/env bash
# 本机（macOS）打包 unsigned IPA。Windows/Linux 上跑不了，因为要 Xcode。
# 用法： ./build-ipa.sh
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v xcodegen >/dev/null 2>&1; then
  echo "缺少 xcodegen，先执行: brew install xcodegen"
  exit 1
fi

xcodegen generate

xcodebuild \
  -project SillyTavernPocket.xcodeproj \
  -scheme SillyTavernPocket \
  -configuration Release \
  -sdk iphoneos \
  -derivedDataPath build \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGN_IDENTITY="" \
  CODE_SIGN_ENTITLEMENTS="" \
  build

APP_PATH="build/Build/Products/Release-iphoneos/SillyTavernPocket.app"
test -d "$APP_PATH"

rm -rf Payout SillyTavernPocket-unsigned.ipa
mkdir -p Payout/Payload
cp -R "$APP_PATH" Payout/Payload/
(cd Payout && zip -qry ../SillyTavernPocket-unsigned.ipa Payload)

echo
echo "产物: $(pwd)/SillyTavernPocket-unsigned.ipa"
ls -lh SillyTavernPocket-unsigned.ipa
