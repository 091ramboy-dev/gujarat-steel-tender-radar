FROM node:24-trixie-slim
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 OCR_LANGS=eng+guj+hin TZ=Asia/Kolkata
WORKDIR /app
COPY --chown=node:node . .
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    ca-certificates util-linux chromium fonts-noto-core poppler-utils tesseract-ocr \
    tesseract-ocr-guj tesseract-ocr-hin tesseract-ocr-eng postgresql-client-17 \
    && rm -rf /var/lib/apt/lists/* \
    && npm ci --omit=dev --no-audit --no-fund \
    && npm run build \
    && rm -rf /root/.npm .next/cache \
    && mkdir /backups && chown node:node /backups
USER node
EXPOSE 3000
CMD ["npm","start"]
