#!/usr/bin/env bash
# 在服务器上更新代码并重建容器。
# 只允许 docker compose build / up -d。禁止 down -v，以免清掉 ./data。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

fail() {
  echo "部署失败"
  docker compose ps || true
  docker compose logs --tail=100 || true
  exit 1
}

echo "==> 同步 origin/main"
git fetch origin
git reset --hard origin/main

# 早期是本机 node 直接占 8090；切到 compose 前先让出端口。
if ss -tlnp 2>/dev/null | grep -q ':8090'; then
  if ! docker compose ps --status running 2>/dev/null | grep -q dzpk; then
    echo "==> 停止占用 8090 的旧 node 进程"
    fuser -k 8090/tcp 2>/dev/null || true
    sleep 1
  fi
fi

echo "==> 构建并启动"
docker compose build
docker compose up -d
docker compose ps

echo "==> 等待 /health"
healthy=0
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
  if curl --fail --silent --show-error http://127.0.0.1:8090/health; then
    echo
    healthy=1
    break
  fi
  sleep 2
done
if [ "$healthy" != 1 ]; then
  fail
fi

echo "部署成功"
docker compose ps
