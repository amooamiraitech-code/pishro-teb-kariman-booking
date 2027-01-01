FROM node:20-alpine
WORKDIR /app
COPY package.json ./
COPY server.mjs index.html admin.html ./
RUN mkdir -p data && chown -R node:node /app
USER node
ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080
CMD ["node", "server.mjs"]
