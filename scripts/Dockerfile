FROM node:22-bookworm-slim AS workspace

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl git procps ripgrep gcc libc6-dev python-is-python3 chromium \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global playwright-core@1.64.1 \
    && install -d -o node -g node /home/node/.local /home/node/.local/share \
        /home/node/.local/share/kilo /home/node/.local/state

RUN npm install --global @lancedb/lancedb@0.26.2

ENV KILO_LANCEDB_PATH=/usr/local/lib/node_modules/@lancedb/lancedb/dist/index.js \
    SOVEREIGN_PLAYWRIGHT_PATH=/usr/local/lib/node_modules/playwright-core \
    SOVEREIGN_BROWSER_EXECUTABLE=/usr/bin/chromium

USER node
WORKDIR /workspace

FROM node:24-bookworm AS compiler
RUN apt-get update && apt-get install -y --no-install-recommends python3-venv \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m venv /opt/zig && /opt/zig/bin/pip install --no-cache-dir ziglang==0.14.0
ENV ZIG=/opt/zig/lib/python3.11/site-packages/ziglang/zig
WORKDIR /source
COPY src/backend/ ./
RUN GITHUB_PATH=/tmp/bun-path node script/kilocode/bun.ts --install \
    && export PATH="$(tail -n 1 /tmp/bun-path):$PATH" npm_config_nodedir=/usr/local \
    && bun install --frozen-lockfile \
    && cd packages/opencode && KILO_CHANNEL=sovereign bun run script/build.ts --target=linux-x64 --skip-install

FROM scratch AS compiled
COPY --from=compiler /source/packages/opencode/dist/@kilocode/cli-linux-x64/bin/ /

FROM workspace AS agent
COPY --from=compiled / /opt/sovereign/
COPY src/plugins/parallel.mjs src/plugins/verify.mjs /opt/sovereign/
ENV SOVEREIGN_PARALLEL_MODULE=/opt/sovereign/parallel.mjs SOVEREIGN_VERIFY=1
ENTRYPOINT ["/opt/sovereign/kilo"]
CMD ["serve", "--hostname", "0.0.0.0", "--port", "4096"]
