# orcad 是无界面服务端，不依赖 GTK/X11 那套桌面库（ldd 只用到 libc/stdc++/m/util），
# 所以直接用官方 node 基底省掉一整套桌面依赖的下载。
FROM registry.lazycat.cloud/wans/library/node:0f8ad8e17af8f4e9

ENV DEBIAN_FRONTEND=noninteractive TZ=Asia/Shanghai

# 容器内走 deb.debian.org 只有 ~150KB/s，装 git 要十几分钟；换阿里云镜像源后 ~1.6MB/s。
RUN sed -i 's|deb.debian.org|mirrors.aliyun.com|g; s|security.debian.org|mirrors.aliyun.com|g' /etc/apt/sources.list /etc/apt/sources.list.d/*.sources 2>/dev/null; \
    apt-get update \
 && apt-get install -y --no-install-recommends git procps tini \
 && rm -rf /var/lib/apt/lists/*

# Orca 运行时（自带 node 24.22.3，版本与上游一致），以及网页客户端静态资源
COPY orca-server /opt/orca-server
COPY web /opt/orca-web
COPY content/proxy.js /opt/proxy.js

# orcad 把身份与运行时状态写在 $HOME/.orca，HOME 必须落在持久卷上，
# 否则每次重建容器都会换一套机器身份、丢掉已配好的项目与模型 Key。
ENV HOME=/data/home \
    ORCA_DATA_DIR=/data/home/.orca \
    ORCAD_PORT=6776 \
    WEB_ROOT=/opt/orca-web \
    PATH=/opt/orca-server/bin:$PATH

RUN mkdir -p /data/home /data/projects \
 && ls /opt/orca-web/web-index.html /opt/orca-web/.orca-web-client-files.json \
 && /opt/orca-server/bin/orca-ide --version

EXPOSE 8080
ENTRYPOINT ["/usr/bin/tini", "--", "/bin/sh", "/lzcapp/pkg/content/entrypoint.sh"]
