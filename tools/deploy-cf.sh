#!/usr/bin/env bash
# 把财务工作台发布到 Cloudflare Workers（静态资源）—— 应急回退通道
#
# 主站 cw.1211.cc.cd 已由 Cloudflare Pages 提供（用 tools/deploy-pages.sh 发布）。
# 这个 Worker 只落在 https://fin-workbench.tel9980.workers.dev，不带自定义域名。
#
# 前置：
#   1. 有 Cloudflare API Token（Workers Scripts:Edit + Zone:Edit + DNS:Edit）
#   2. export CLOUDFLARE_API_TOKEN=...  CLOUDFLARE_ACCOUNT_ID=...
#
# 用法： bash tools/deploy-cf.sh
set -euo pipefail
cd "$(dirname "$0")/.."

[ -n "${CLOUDFLARE_API_TOKEN:-}" ] || { echo "缺少 CLOUDFLARE_API_TOKEN"; exit 1; }
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY NODE_USE_ENV_PROXY 2>/dev/null || true

echo "==> 1/3 构建单文件"
node build.js

echo "==> 2/3 准备发布目录"
rm -rf deploy/public && mkdir -p deploy/public
cp 财务系统.html deploy/public/index.html
cp 使用说明.md deploy/public/使用说明.md 2>/dev/null || true
cp deploy/static/manifest.webmanifest deploy/static/sw.js deploy/static/icon.svg deploy/public/
cp deploy/static/_headers deploy/public/_headers   # Pages 认这个文件；Worker 会忽略

echo "==> 3/3 上传到 Cloudflare"
cd deploy
npx --yes wrangler@4 deploy
echo "==> 完成（回退通道）：https://fin-workbench.tel9980.workers.dev/"
