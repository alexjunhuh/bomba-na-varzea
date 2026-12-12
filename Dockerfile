FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8077
COPY package.json server.js sim.js index.html style.css game.js README.md manifest.webmanifest bomba-na-varzea-icone-quadrado.png ./
USER node
EXPOSE 8077
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/api/health >/dev/null || exit 1
CMD ["node", "server.js"]
