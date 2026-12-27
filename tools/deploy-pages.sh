#!/usr/bin/env bash
# 把财务工作台发布到 Cloudflare Pages（直接上传模式），产出 fin-workbench-7pj.pages.dev
#
# 这是**主站**发布通道：cw.1211.cc.cd 的 DNS 是一条指向 fin-workbench-7pj.pages.dev 的 CNAME，
# 由 Pages 项目 fin-workbench 的自定义域名提供 HTTPS 与证书。
# tools/deploy-cf.sh 是回退通道（Worker，只落在 workers.dev，不绑域名）。
#
# 前置：export CLOUDFLARE_API_TOKEN=...  CLOUDFLARE_ACCOUNT_ID=...
# 用法： bash tools/deploy-pages.sh [分支名，默认 master]
set -euo pipefail
cd "$(dirname "$0")/.."

[ -n "${CLOUDFLARE_API_TOKEN:-}" ] || { echo "缺少 CLOUDFLARE_API_TOKEN"; exit 1; }
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY NODE_USE_ENV_PROXY 2>/dev/null || true

# v88：栈目录 .env 里的 CLOUDFLARE_ACCOUNT_ID 还是旧账号（fb907…），跟 token 实际所属账号（7362…）不一致，
# wrangler 会报 `Authentication error [code: 10000]`，而错误信息只说「检查 token 权限」，很容易查半天。
# 这里优先用项目自己记录过的账号（.wrangler/cache/pages.json），没有才回落到环境变量。
if [ -f .wrangler/cache/pages.json ]; then
  ACC=$(node -e "try{console.log(require('./.wrangler/cache/pages.json').account_id||'')}catch(e){}" 2>/dev/null || true)
  if [ -n "$ACC" ] && [ "$ACC" != "${CLOUDFLARE_ACCOUNT_ID:-}" ]; then
    echo "==> 账号校正：环境里是 ${CLOUDFLARE_ACCOUNT_ID:-空}，改用项目记录的 $ACC"
    export CLOUDFLARE_ACCOUNT_ID="$ACC"
  fi
fi

# v89.1：.env 里的 CLOUDFLARE_API_TOKEN 属于「另一个账号」（fb907…，只有 stocknote/yuban 那几个项目），
# 拿它去发 fin-workbench（在 7362… 名下）会报 `Authentication error [code: 10000]` —— 而错误信息只说
# 「检查 token 权限」，很容易查半天。CLOUDFLARE_DNS_TOKEN 反而能访问 7362 的 Pages 项目。
# 这里先探一次：当前 token 能不能看见目标账号的 Pages；看不见就自动换成能看见的那个。
if [ "${SKIP_TOKEN_PROBE:-0}" != "1" ]; then
  PROBE=$(node -e '
    const tok = process.env.CLOUDFLARE_API_TOKEN || "", tok2 = process.env.CLOUDFLARE_DNS_TOKEN || "", acc = process.env.CLOUDFLARE_ACCOUNT_ID || "";
    if (!tok || !acc) { console.log("skip"); process.exit(0); }
    const probe = (t) => fetch(`https://api.cloudflare.com/client/v4/accounts/${acc}/pages/projects`, { headers: { Authorization: "Bearer " + t } })
      .then(r => r.json()).then(j => !!j.success).catch(() => false);
    probe(tok).then(ok => {
      if (ok) { console.log("ok"); return; }
      if (!tok2) { console.log("fail"); return; }
      return probe(tok2).then(ok2 => console.log(ok2 ? "swap" : "fail"));
    });
  ' 2>/dev/null || echo skip)
  case "$PROBE" in
    swap) echo "==> 令牌校正：当前 CLOUDFLARE_API_TOKEN 看不到账号 $CLOUDFLARE_ACCOUNT_ID，改用 CLOUDFLARE_DNS_TOKEN"
          export CLOUDFLARE_API_TOKEN="$CLOUDFLARE_DNS_TOKEN" ;;
    fail) echo "!! 两个 token 都看不到账号 $CLOUDFLARE_ACCOUNT_ID 的 Pages，先去检查 .env"; exit 1 ;;
  esac
fi

BRANCH="${1:-master}"

echo "==> 1/3 构建单文件"
node build.js

# v100.6.1：线上发压缩版（esbuild 压 script，HTML/CSS 不动），本地 财务系统.html 保持可读。
# 体积超预算或压缩版起不来会直接失败，不推半成品。
echo "==> 1.5/3 压缩发布产物"
node tools/minify.js --check

echo "==> 2/3 准备发布目录"
rm -rf deploy/public && mkdir -p deploy/public
cp dist/财务系统.min.html deploy/public/index.html
cp 使用说明.md deploy/public/使用说明.md 2>/dev/null || true
mkdir -p deploy/public/docs && cp "docs/上手指南_从新建账套到全年账.md" deploy/public/docs/ 2>/dev/null || true
cp docs/岗位手册_*.md deploy/public/docs/ 2>/dev/null || true
cp deploy/static/manifest.webmanifest deploy/static/sw.js deploy/static/icon.svg deploy/public/
cp deploy/static/_headers deploy/public/_headers   # Pages 认这个文件；Worker 会忽略

echo "==> 3/3 上传到 Cloudflare Pages"
npx --yes wrangler@4 pages deploy deploy/public --project-name=fin-workbench --branch="$BRANCH" --commit-dirty=true
echo "==> 完成：https://cw.1211.cc.cd/  （镜像：https://fin-workbench-7pj.pages.dev/）"
