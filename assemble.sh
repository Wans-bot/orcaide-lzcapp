#!/bin/sh
# 组装或刷新 build context：server 运行时 + 浏览器客户端静态资源。
# 用法: ./assemble.sh <orca-server.tar.gz> <renderer目录>
set -eu

PKG=$(cd "$(dirname "$0")" && pwd)
SERVER_TGZ=$1
RENDERER_DIR=$2

rm -rf "$PKG/orca-server" "$PKG/web"
tar -xzf "$SERVER_TGZ" -C "$PKG"
# 归档顶层目录名带版本号，统一成 orca-server
TOP=$(ls -d "$PKG"/orca-server-* | head -1)
mv "$TOP" "$PKG/orca-server"

mkdir -p "$PKG/web"
cp -r "$RENDERER_DIR/assets" "$RENDERER_DIR/cmaps" "$RENDERER_DIR/standard_fonts" \
      "$RENDERER_DIR/wasm" "$RENDERER_DIR/web-index.html" "$PKG/web/"

# orcad 只认 manifest 里列出的文件，漏一个就整体禁用浏览器客户端。
python3 - "$PKG/web" <<'PY'
import json, os, sys
root = sys.argv[1]
names = ["web-index.html"]
for sub in ("assets", "cmaps", "standard_fonts", "wasm"):
    d = os.path.join(root, sub)
    if os.path.isdir(d):
        names += [f"{sub}/{f}" for f in sorted(os.listdir(d))]
with open(os.path.join(root, ".orca-web-client-files.json"), "w") as fh:
    json.dump(names, fh)
print(f"web files: {len(names)}")
PY

du -sh "$PKG/orca-server" "$PKG/web"
cat "$PKG/orca-server/VERSION"
