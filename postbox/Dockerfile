FROM node:24-alpine
WORKDIR /app

COPY package.json server.js ./
# A fresh volume keeps this ownership. An old root-owned volume does not.
RUN mkdir -p /data && chown node:node /data

ENV PORT=9000
ENV POSTBOX_FILE=/data/messages.json
USER node
CMD ["node", "server.js"]
