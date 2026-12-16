# One server for the web studio and the API. See docs/OFF_REPLIT.md.
FROM node:24-bookworm-slim

# ffmpeg renders movies; DejaVu is the font used on storyboard cards.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core ca-certificates \
  && rm -rf /var/lib/apt/lists/*
RUN npm install -g pnpm@10.34.9

WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile \
  --filter workspace \
  --filter "@workspace/api-server..." \
  --filter "@workspace/creative-studio..." \
  --filter "@workspace/db..."

# The publishable key is public and is built into the web app.
ARG VITE_CLERK_PUBLISHABLE_KEY
RUN test -n "$VITE_CLERK_PUBLISHABLE_KEY" || (echo "Set the VITE_CLERK_PUBLISHABLE_KEY build argument" >&2; exit 1)
RUN VITE_CLERK_STATIC_KEY=true PORT=8080 BASE_PATH=/ NODE_ENV=production \
  pnpm --filter @workspace/creative-studio run build
RUN pnpm --filter @workspace/api-server run build

ENV NODE_ENV=production \
  PORT=8080 \
  CLERK_STATIC_KEY=true \
  STATIC_DIR=/app/artifacts/creative-studio/dist/public
EXPOSE 8080
CMD ["node", "--enable-source-maps", "artifacts/api-server/dist/index.mjs"]
