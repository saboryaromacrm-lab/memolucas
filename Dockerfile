# Alternativa con Docker (por ejemplo, si más adelante usás Dokploy).
FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production TZ=America/Argentina/Buenos_Aires DATA_DIR=/app/data PORT=3000 HOST=0.0.0.0
# ffmpeg y yt-dlp: para resumir videos (yt-dlp se actualiza solo al arrancar y una vez por día).
# libheif-tools (fotos del iPhone) y poppler-utils (la primera hoja de los PDF): para Documentos.
RUN apk add --no-cache tzdata wget ffmpeg python3 libheif-tools poppler-utils \
  && wget -qO /usr/local/bin/yt-dlp https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp \
  && chmod +x /usr/local/bin/yt-dlp
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --from=build /app/web/dist ./web/dist
COPY drizzle ./drizzle
VOLUME ["/app/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://localhost:3000/health || exit 1
CMD ["node", "dist/index.js"]
