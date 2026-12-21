#!/usr/bin/env bash
# 部署云备份 Worker（cloud/worker.mjs + D1 库 fin-workbench-cloud）
#
# 前置（二选一）：
#   export CLOUDFLARE_API_TOKEN=...   （账号 7362… 的 Workers Scripts + D1 编辑权限）
#   export CLOUDFLARE_DNS_TOKEN=...   （本机 /root/.dsh/.env 里那把，权限够）
#   export CLOUDFLARE_ACCOUNT_ID=...  （默认就是 7362bcc9f4ecec8318bceefe1cc53b28）
#
# 用法： bash tools/deploy-cloud.sh
set -euo pipefail
cd "$(dirname "$0")/.."

TOKEN="${CLOUDFLARE_API_TOKEN:-${CLOUDFLARE_DNS_TOKEN:-}}"
[ -n "$TOKEN" ] || { echo "缺少 CLOUDFLARE_API_TOKEN / CLOUDFLARE_DNS_TOKEN"; exit 1; }
export CLOUDFLARE_API_TOKEN="$TOKEN"
export CLOUDFLARE_ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-7362bcc9f4ecec8318bceefe1cc53b28}"
# 本机 shell 常带代理变量，wrangler 走代理会 TLS 失败
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY ALL_PROXY all_proxy NODE_USE_ENV_PROXY 2>/dev/null || true

echo "==> 建表 / 补表结构（幂等：schema.sql 全是 IF NOT EXISTS）"
cd cloud
npx --yes wrangler@4 d1 execute fin-workbench-cloud --remote --file schema.sql -y

echo "==> 部署 Worker（cloud/worker.mjs：老云备份 + 新多用户账本同一份代码）"
npx --yes wrangler@4 deploy

echo "==> 自检"
curl -sS https://fin-workbench-cloud.tel9980.workers.dev/health || true
echo
echo "==> 完成：https://fin-workbench-cloud.tel9980.workers.dev/health"
