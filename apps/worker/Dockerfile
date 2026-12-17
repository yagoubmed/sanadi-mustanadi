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
# poppler-utils rasterizes scanned PDF pages; LibreOffice Writer converts the
# owner's original Word/ODF file straight to a faithful PDF; antiword/catdoc read
# legacy binary Word files; TeX Live/XeLaTeX compiles LaTeX workspace sources;
# Chromium deps for Puppeteer.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      poppler-utils \
      libreoffice-writer \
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
      ca-certificates \
      fonts-liberation \
      chromium \
      libasound2 \
      libatk-bridge2.0-0 \
      libatk1.0-0 \
      libcairo2 \
      libcups2 \
      libdbus-1-3 \
      libdrm2 \
      libgbm1 \
      libgtk-3-0 \
      libnspr4 \
      libnss3 \
      libpango-1.0-0 \
      libpangocairo-1.0-0 \
      libx11-6 \
      libx11-xcb1 \
      libxcb1 \
      libxcomposite1 \
      libxcursor1 \
      libxdamage1 \
      libxext6 \
      libxfixes3 \
      libxi6 \
      libxrandr2 \
      libxrender1 \
      libxss1 \
      libxtst6 \
      wget \
      xdg-utils \
 && fc-cache -f \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium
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
