# build: every dependency, the bundle (rspack puts src and libs in dist)
FROM node:24-slim AS build
WORKDIR /app
COPY backend/package.json backend/package-lock.json backend/prisma.config.ts ./
COPY backend/prisma ./prisma
# postinstall generates the prisma client
RUN npm ci
COPY web/package.json web/package-lock.json ./web/
RUN npm ci --prefix web
COPY backend ./
COPY web ./web
# shown in the web app's user menu
ARG COMMIT_SHA=dev
# the web app's build goes to web/dist, which the app serves
RUN npm run build && VITE_COMMIT_SHA=$COMMIT_SHA npm run build --prefix web

# the app: production dependencies, the bundle and what it reads at runtime
FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./
# the prisma client is in the bundle already
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --from=build /app/web/dist ./web/dist
RUN mkdir -p data/blobs data/uploads && chown -R node:node data
# the ocr plugin runs it (README, OCR); a language is one more tesseract-ocr-*
RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng tesseract-ocr-srp tesseract-ocr-srp-latn && rm -rf /var/lib/apt/lists/*
USER node
EXPOSE 3000 50051
CMD ["node", "dist/main.js"]
