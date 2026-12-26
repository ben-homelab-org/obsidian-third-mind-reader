# Obsidian desktop on a virtual display, with its DevTools port reachable from
# outside the container. The vault (fixtures plus the plugin build) is copied in
# at /vault by the test harness.
FROM debian:bookworm-slim

ARG OBSIDIAN_VERSION=1.16.2

RUN apt-get update && apt-get install -y --no-install-recommends \
        ca-certificates curl xvfb socat \
        libgtk-3-0 libnss3 libasound2 libgbm1 libxss1 libxtst6 libsecret-1-0 libdrm2 \
        fonts-dejavu-core \
    && curl -fsSL -o /tmp/obsidian.deb \
        "https://github.com/obsidianmd/obsidian-releases/releases/download/v${OBSIDIAN_VERSION}/obsidian_${OBSIDIAN_VERSION}_amd64.deb" \
    && apt-get install -y --no-install-recommends /tmp/obsidian.deb \
    && rm -rf /tmp/obsidian.deb /var/lib/apt/lists/*

# Opens /vault on launch instead of the vault picker. `updateDisabled` keeps the
# pinned version: Obsidian otherwise downloads a newer app bundle at startup.
RUN mkdir -p /profile && printf '%s' \
    '{"updateDisabled":true,"vaults":{"e2evault0000001":{"path":"/vault","ts":1,"open":true}}}' \
    > /profile/obsidian.json

# Chromium binds DevTools to loopback only; socat publishes it on 9223.
CMD Xvfb :99 -screen 0 1366x1024x24 & \
    socat TCP-LISTEN:9223,fork,reuseaddr TCP:127.0.0.1:9222 & \
    DISPLAY=:99 exec /opt/Obsidian/obsidian --no-sandbox --disable-gpu \
        --user-data-dir=/profile --remote-debugging-port=9222
