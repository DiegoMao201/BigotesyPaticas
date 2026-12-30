# Next.js Dockerfile — usa node:22-alpine, evita Nixpacks y su store pesado
FROM node:22-alpine AS base

FROM base AS deps
WORKDIR /app
ENV NODE_ENV=development
RUN corepack enable
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

FROM base AS builder
WORKDIR /app
RUN corepack enable
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# NEXT_PUBLIC_* vars must be baked in at build time for the browser bundle
ARG NEXT_PUBLIC_API_BASE_URL=https://api.bigotesypaticas.com
ENV NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL
RUN pnpm build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3001
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs
COPY --from=builder /app/public ./public
RUN mkdir -p /app/.next/static && chown nextjs:nodejs /app/.next
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
USER nextjs
EXPOSE 3001
# Con esto el despliegue espera a que la versión nueva responda antes de apagar la vieja:
# sin él había unos segundos de "no se pudo conectar" en cada publicación (30-dic-2026).
HEALTHCHECK --interval=5s --timeout=5s --start-period=60s --retries=12 \
    CMD wget -q -O /dev/null http://$HOSTNAME:3001/login || exit 1
CMD ["node", "server.js"]
