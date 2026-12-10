# SOLAO table booking — one container: Express API + built React client.
FROM node:22-alpine

WORKDIR /app

COPY server/package*.json server/
COPY client/package*.json client/
RUN npm --prefix server ci --omit=dev \
  && npm --prefix client ci

COPY server server
COPY client client
RUN npm --prefix client run build && rm -rf client/node_modules

ENV NODE_ENV=production
ENV SERVE_CLIENT=true
WORKDIR /app/server
CMD ["node", "src/server.js"]
