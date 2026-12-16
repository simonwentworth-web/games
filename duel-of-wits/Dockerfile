# Duel of Wits game server: the web game, its API and the AI quizmasters.
# No dependencies to install: it runs on Node's standard library (22+ for its WebSocket).
FROM node:22-slim
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data
WORKDIR /app
COPY package.json server.js ai.js studio.js entitlements.js accounts.js index.html manifest.webmanifest ./
COPY js ./js
COPY css ./css
COPY assets ./assets
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8080
CMD ["node", "server.js"]
