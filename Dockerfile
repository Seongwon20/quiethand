# Node 24: 내장 SQLite(node:sqlite) 사용
FROM node:24-alpine

WORKDIR /app

# 의존성 먼저 설치해 레이어 캐시 활용
COPY package*.json ./
RUN npm ci --omit=dev

COPY server.js storage.js ./
COPY public ./public

ENV PORT=3000 DB_FILE=/data/quiethand.db NODE_NO_WARNINGS=1
VOLUME /data
EXPOSE 3000

CMD ["node", "server.js"]
