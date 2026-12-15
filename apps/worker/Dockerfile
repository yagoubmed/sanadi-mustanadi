FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/db/package.json packages/db/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY apps/web/package.json apps/web/package.json
RUN --mount=type=cache,target=/root/.npm,sharing=locked \
    npm ci --ignore-scripts --fetch-retries=10 --fetch-retry-mintimeout=20000 --fetch-retry-maxtimeout=120000 --fetch-timeout=600000

FROM deps AS build
WORKDIR /app
COPY . .
RUN ./node_modules/.bin/prisma generate --schema=packages/db/prisma/schema.prisma
RUN npm run build -w @sanadi/db && npm run build -w @sanadi/worker

FROM node:22-bookworm-slim AS runner
WORKDIR /app
# poppler-utils rasterizes scanned PDF pages; antiword/catdoc read legacy binary
# Word files; TeX Live/XeLaTeX compiles LaTeX workspace sources.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      poppler-utils \
      antiword \
      catdoc \
      fontconfig \
      texlive-xetex \
      texlive-latex-recommended \
      texlive-fonts-recommended \
      texlive-lang-arabic \
      texlive-lang-french \
      fonts-noto-core \
      fonts-noto-extra \
      fonts-dejavu-core \
 && fc-cache -f \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/apps/worker/dist ./apps/worker/dist
COPY --from=build /app/apps/worker/package.json ./apps/worker/package.json
COPY --from=build /app/apps/worker/assets ./apps/worker/assets
COPY --from=build /app/apps/worker/assets ./assets
COPY --from=build /app/packages/db ./packages/db
COPY --from=build /app/packages/shared ./packages/shared
COPY --from=build /app/scripts ./scripts
CMD ["node", "apps/worker/dist/apps/worker/src/main.js"]
