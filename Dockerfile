FROM node:24-bookworm-slim
WORKDIR /app
COPY runtime/ ./runtime/
RUN apt-get update && apt-get install -y --no-install-recommends imagemagick fonts-dejavu-core && rm -rf /var/lib/apt/lists/* && command -v flock && command -v montage
USER node
CMD ["node","runtime/server.mjs"]
