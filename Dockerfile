# HMS — hardened multi-stage Next.js + Prisma runtime
FROM node:20-alpine AS dependencies
RUN apk add --no-cache libc6-compat openssl
WORKDIR /app
COPY package.json package-lock.json ./
COPY prisma ./prisma/
RUN npm ci

FROM dependencies AS build
WORKDIR /app
COPY . .
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
# These are non-production placeholders for compile-time route evaluation only.
RUN DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build \
    NEXTAUTH_SECRET=build-time-placeholder-only-32-characters \
    NEXTAUTH_URL=http://127.0.0.1:3000 \
    npm run build

FROM node:20-alpine AS runtime
RUN apk add --no-cache libc6-compat openssl \
 && addgroup -S hms -g 10001 \
 && adduser -S hms -u 10001 -G hms
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build --chown=hms:hms /app/.next/standalone ./
COPY --from=build --chown=hms:hms /app/.next/static ./.next/static
COPY --from=build --chown=hms:hms /app/public ./public
COPY --from=build --chown=hms:hms /app/scripts/production-security-preflight.cjs ./scripts/production-security-preflight.cjs
USER hms
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
 CMD node -e "fetch('http://127.0.0.1:3000/api/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "-c", "node scripts/production-security-preflight.cjs && exec node server.js"]
