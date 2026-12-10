# 财务工作台 —— 镜像版（不装 Node、不装数据库，一条 docker run 就能用）
#
# 构建上下文是这个目录（packaging/docker），里面的 index.html 由 tools/pack.js
# 从构建产物 `财务系统.html` 复制过来 —— 镜像里跑的就是和网页版一模一样的那一份。
#
#   docker build -t fin-workbench .
#   docker run -d --name fin-workbench -p 8080:80 fin-workbench
#   → 浏览器打开 http://127.0.0.1:8080/
#
# 数据存在浏览器本地（localStorage / IndexedDB），不在容器里：
# 删容器不丢账，换浏览器才丢账 —— 所以容器重启、升级镜像都不影响账套。

FROM nginx:1.27-alpine

LABEL org.opencontainers.image.title="财务工作台" \
      org.opencontainers.image.description="单文件离线财务工作台：记账、对账、报表、税负参考。纯静态，无后端、无数据库、不联网。" \
      org.opencontainers.image.source="https://github.com/tel9980/fin-workbench" \
      org.opencontainers.image.licenses="MIT"

# 换掉默认站点配置：中文不乱码、gzip、首页不缓存（升级镜像后刷新即生效）
RUN printf '%s\n' \
  'server {' \
  '    listen       80;' \
  '    server_name  _;' \
  '    charset      utf-8;' \
  '    root         /usr/share/nginx/html;' \
  '    index        index.html;' \
  '' \
  '    gzip              on;' \
  '    gzip_min_length   1024;' \
  '    gzip_comp_level   6;' \
  '    # 注意：text/html 是 nginx 默认就压的，写进来会报 duplicate MIME type' \
  '    gzip_types        text/css application/javascript application/json image/svg+xml;' \
  '' \
  '    # 健康检查专用：直接回一行纯文本，不去读 2.6MB 的首页' \
  '    location = /healthz {' \
  '        access_log off;' \
  '        default_type text/plain;' \
  '        add_header Cache-Control "no-store";' \
  '        return 200 "ok\n";' \
  '    }' \
  '' \
  '    # 首页永远取最新的那份，不要缓存 —— 否则换了镜像浏览器还在跑老版本' \
  '    location = /index.html {' \
  '        add_header Cache-Control "no-store, must-revalidate";' \
  '        add_header X-Content-Type-Options "nosniff";' \
  '    }' \
  '' \
  '    location / {' \
  '        try_files $uri $uri/ /index.html;' \
  '    }' \
  '}' \
  > /etc/nginx/conf.d/default.conf

COPY index.html /usr/share/nginx/html/index.html

EXPOSE 80

# 健康检查用 busybox wget（alpine 自带，不需要额外装 curl）
# 打 /healthz 而不是 /index.html：不读 2.6MB 首页，容器闲着时也不白耗 CPU
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1

# nginx 官方镜像的 ENTRYPOINT 保持不动：它会处理信号、日志转到 stdout
