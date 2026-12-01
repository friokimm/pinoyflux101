FROM node:24-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY public ./public

RUN mkdir -p /app/data

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8001
ENV SQLITE_PATH=/app/data/pinoyflux.sqlite

EXPOSE 8001

CMD ["node", "src/index.js"]
