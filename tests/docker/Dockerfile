# Test-only Linux X11 desktop image for headless VS Code extension tests.
# Never shipped in the VSIX or used in production.
FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    dbus-x11 \
    fonts-dejavu-core \
    git \
    libasound2 \
    libatk-bridge2.0-0 \
    libatk1.0-0 \
    libcairo2 \
    libcups2 \
    libdrm2 \
    libgbm1 \
    libgtk-3-0 \
    libnspr4 \
    libnss3 \
    libpango-1.0-0 \
    libsecret-1-0 \
    libxcomposite1 \
    libxdamage1 \
    libxfixes3 \
    libxkbcommon0 \
    libxkbfile1 \
    libxrandr2 \
    libxshmfence1 \
    openbox \
    tini \
    xauth \
    xclip \
    xvfb \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack enable \
    && corepack prepare "$(node -p "require('./package.json').packageManager")" --activate \
    && pnpm install --frozen-lockfile

COPY tests/docker/entrypoint.sh /usr/local/bin/qa-test-entrypoint
RUN sed -i 's/\r$//' /usr/local/bin/qa-test-entrypoint \
    && chmod 0755 /usr/local/bin/qa-test-entrypoint \
    && useradd --uid 10001 --create-home tester \
    && mkdir -p /work /opt/vscode-test /out \
    && chown -R 10001:10001 /work /opt/vscode-test /out \
    && chmod 0777 /work /opt/vscode-test

ENV DISPLAY=:99 \
    HOME=/home/tester \
    QUICK_ACTIONS_CONTAINER=1

USER 10001:10001
WORKDIR /work
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/qa-test-entrypoint"]
