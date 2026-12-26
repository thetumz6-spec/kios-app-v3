# ---------- Hospital KIOS API (Fastify) ----------
FROM node:20-bookworm-slim

ENV NODE_ENV=production \
    TZ=Asia/Bangkok \
    PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true

WORKDIR /app

# dependencies first (better layer caching)
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# app code + static frontend
COPY . .
RUN mkdir -p tmp logs public/json public/img public/img/uploads/slides

EXPOSE 40004

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://localhost:'+(process.env.PORT||40004)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "app.js"]
