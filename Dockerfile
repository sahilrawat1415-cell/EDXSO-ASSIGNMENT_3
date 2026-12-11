FROM node:22-bookworm-slim

WORKDIR /app
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
ENV COREPACK_HOME=/usr/local/corepack
ENV NEXT_TELEMETRY_DISABLED=1

RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod=false

COPY . .
RUN NODE_OPTIONS="--max-old-space-size=3072" RAYON_NUM_THREADS=2 TOKIO_WORKER_THREADS=2 pnpm exec next typegen \
  && NODE_OPTIONS="--max-old-space-size=3072" RAYON_NUM_THREADS=2 TOKIO_WORKER_THREADS=2 pnpm build

RUN mkdir -p /app/data /home/node/.cache && chown -R 1000:1000 /app /home/node

USER 1000
ENV NODE_ENV=production
ENV HOME=/home/node
ENV OPENCREWBOT_DATA_DIR=/app/data
ENV PORT=3000

EXPOSE 3000
CMD ["node", "./node_modules/next/dist/bin/next", "start", "-H", "0.0.0.0"]
