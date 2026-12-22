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

echo "==> 灌 secrets（v245 邮件验证码；没配就跳过，不报错）"
# RESEND_API_KEY 用 wrangler secret 存，不进代码不进 git。没有这个环境变量就跳过。
if [ -n "${RESEND_API_KEY:-}" ]; then
  printf '%s' "$RESEND_API_KEY" | npx --yes wrangler@4 secret put RESEND_API_KEY
else
  echo "    跳过：没有 RESEND_API_KEY（注册验证码 / 找回密码会不可用，其余功能正常）"
fi

echo "==> 部署 Worker（cloud/worker.mjs：老云备份 + 多用户账本 + 定时快照）"
# --var 只在部署命令里生效（不落盘），生产环境默认开邮箱验证 + 快照保留 40 份
DEPLOY_ARGS=(deploy)
DEPLOY_ARGS+=(--var "REQUIRE_EMAIL_VERIFY:1")
DEPLOY_ARGS+=(--var "SNAPSHOT_KEEP:40")
[ -n "${MAIL_FROM:-}" ] && DEPLOY_ARGS+=(--var "MAIL_FROM:${MAIL_FROM}")
[ -n "${ALLOW_ORIGINS:-}" ] && DEPLOY_ARGS+=(--var "ALLOW_ORIGINS:${ALLOW_ORIGINS}")
npx --yes wrangler@4 "${DEPLOY_ARGS[@]}"

echo "==> 自检"
curl -sS https://fin-workbench-cloud.tel9980.workers.dev/health || true
echo
echo "==> 配置自检（v245：验证码开关 / 邮件是否配好）"
curl -sS https://fin-workbench-cloud.tel9980.workers.dev/v1/config || true
echo
echo "==> 完成：https://fin-workbench-cloud.tel9980.workers.dev/health"
