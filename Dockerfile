FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY src/ ./src/
USER node
ENV NODE_ENV=production DEALS_MODE=fixture FIXTURE_LISTEN_ALL=1
EXPOSE 3000
CMD ["node", "src/server.ts"]
