FROM node:24-alpine
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY openapi.yaml ./
COPY src ./src
COPY ui ./ui
RUN npm run build

ENV NODE_ENV=production
USER node
CMD ["node", "dist/index.js"]
