#!/usr/bin/env bash
# 下载 nodejs-mobile 的 iOS 框架到 Frameworks/NodeMobile.framework
# 版本固定 18.20.4（最后一个 18.x 稳定线）
set -euo pipefail

VERSION="${NODE_MOBILE_VERSION:-18.20.4}"
DEST="Frameworks"
mkdir -p "$DEST"

if [ -d "$DEST/NodeMobile.framework" ]; then
  echo "已存在 NodeMobile.framework，跳过下载"
  exit 0
fi

ASSETS=(
  "https://github.com/nodejs-mobile/nodejs-mobile/releases/download/v${VERSION}/nodejs-mobile-v${VERSION}-ios.zip"
  "https://github.com/nodejs-mobile/nodejs-mobile/releases/download/v${VERSION}/nodejs-mobile-v${VERSION}-ios.zip"
)

tmp="$(mktemp -d)"
ok=0
for url in "${ASSETS[@]}"; do
  echo "尝试: $url"
  if curl -fL --retry 3 --retry-delay 2 -o "$tmp/nm.zip" "$url"; then ok=1; break; fi
done

if [ "$ok" -ne 1 ]; then
  echo "下载失败。手动做法：从 https://github.com/JaneaSystems/nodejs-mobile/releases 下载 iOS 包，"
  echo "解压后把 NodeMobile.framework 放到 $(pwd)/$DEST/ 下，再重新跑构建。"
  exit 1
fi

unzip -q "$tmp/nm.zip" -d "$tmp/out"
# 优先真机切片：NodeMobile.xcframework/ios-arm64/NodeMobile.framework
FRAMEWORK="$(find "$tmp/out" -type d -path '*ios-arm64*' -name 'NodeMobile.framework' | head -1)"
if [ -z "$FRAMEWORK" ]; then
  FRAMEWORK="$(find "$tmp/out" -name 'NodeMobile.framework' -type d | head -1)"
fi
echo "使用 framework: $FRAMEWORK"
if [ -z "$FRAMEWORK" ]; then
  echo "压缩包里没找到 NodeMobile.framework"
  exit 1
fi

rm -rf "$DEST/NodeMobile.framework"
cp -R "$FRAMEWORK" "$DEST/"
echo "已就位: $DEST/NodeMobile.framework"
ls -la "$DEST/NodeMobile.framework" | head -20
