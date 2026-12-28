FROM node:22-alpine AS web
WORKDIR /app
COPY package.json package-lock.json ./
COPY api/package.json api/
COPY web/package.json web/
COPY cli/package.json cli/
COPY packages/crypto/package.json packages/crypto/
RUN npm ci --no-audit --no-fund
COPY packages packages
COPY web web
RUN npm run build

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY api/package.json api/
COPY web/package.json web/
COPY cli/package.json cli/
COPY packages/crypto/package.json packages/crypto/
RUN npm ci --omit=dev -w api -w packages/crypto --no-audit --no-fund && npm cache clean --force
COPY packages packages
COPY api api
COPY --from=web /app/web/dist web/dist
# El código queda a nombre de root: el proceso puede leerlo, no modificarlo.
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "api/src/server.js"]
