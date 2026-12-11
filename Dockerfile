FROM node:22-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0

RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm exec next typegen && pnpm build

RUN mkdir -p /app/data
ENV OPENCREWBOT_DATA_DIR=/app/data
ENV PORT=3000

EXPOSE 3000
CMD ["pnpm", "run", "start:cloud"]
