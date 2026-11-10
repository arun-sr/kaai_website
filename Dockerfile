# KAAI course platform — production image.
#   docker build -t kaai-platform .
# Stages:
#   build   full toolchain (also used by the one-off `migrate` and `tools` services)
#   runner  minimal Next.js standalone server, runs as a non-root user

FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
# prisma.config.ts reads DATABASE_URL; generating the client doesn't connect, so a placeholder is fine at build time.
ARG DATABASE_URL=postgresql://build:build@localhost:5432/build
ENV DATABASE_URL=${DATABASE_URL}
# Bunny pull-zone host for course thumbnails (e.g. kaai.b-cdn.net); baked into the build.
ARG IMAGE_CDN_HOST=
ENV IMAGE_CDN_HOST=${IMAGE_CDN_HOST}
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
RUN groupadd --system --gid 1001 kaai && useradd --system --uid 1001 --gid kaai kaai
COPY --from=build --chown=kaai:kaai /app/.next/standalone ./
COPY --from=build --chown=kaai:kaai /app/.next/static ./.next/static
COPY --from=build --chown=kaai:kaai /app/public ./public
USER kaai
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.js"]
