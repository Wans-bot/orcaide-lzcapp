#!/bin/sh
# Orcaide 启动：先起 orcad（容器内 6776），再由同源代理对外提供网页客户端。
set -u

DATA=/data
mkdir -p "$HOME" "$DATA/projects"

NODE_BIN=$(ls /opt/orca-server/runtimes/*/bin/node 2>/dev/null | head -1)
if [ -z "$NODE_BIN" ]; then
  echo "[orcaide] bundled node not found" >&2
  exit 1
fi

echo "[orcaide] starting orcad on 0.0.0.0:${ORCAD_PORT}"
"$NODE_BIN" /opt/orca-server/orcad/orcad-server.js \
  --bind 0.0.0.0 \
  --port "$ORCAD_PORT" \
  --web-client-root "$WEB_ROOT" \
  --allow-public \
  >>"$DATA/orcad.log" 2>&1 &

pid=$!
# 持久化日志含旧进程的 Bound endpoint，不可作为本次就绪证据。
i=0
until "$NODE_BIN" -e 'fetch("http://127.0.0.1:"+process.env.ORCAD_PORT+"/web-index.html",{signal:AbortSignal.timeout(1500)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))'; do
  if ! kill -0 "$pid" 2>/dev/null || [ "$i" -ge 90 ]; then
    echo "[orcaide] current orcad web client not ready" >&2
    exit 1
  fi
  i=$((i + 1))
  sleep 1
done

exec "$NODE_BIN" /lzcapp/pkg/content/proxy.js
