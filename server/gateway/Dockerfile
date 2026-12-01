FROM node:22-alpine

WORKDIR /app
COPY gateway/server.js /app/server.js
COPY gateway/config.docker.json /app/config.json

ENV NODE_ENV=production
EXPOSE 8100
CMD ["node", "server.js"]
