# Production image for Fly.io. Node runs the TypeScript sources itself (type stripping): no build step.
FROM node:26-slim

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# What goes in is decided by .dockerignore: sources, content, migrations and private/review.md only.
COPY . .

USER node
EXPOSE 3000
CMD ["node", "src/main.ts"]
