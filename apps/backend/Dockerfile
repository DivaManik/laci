# Backend (API + indexer + keeper) image. NOT BUILT OR TESTED in this repo's history (no Docker on the dev machine) — see docs/deploy.md.
# Build from the REPO ROOT:  docker build -f apps/backend/Dockerfile -t laci-backend .
FROM node:22-slim
RUN corepack enable && corepack prepare pnpm@10.27.0 --activate
WORKDIR /app
COPY . .
# full workspace install (tsx is a root devDependency; better-sqlite3 fetches its prebuilt binary, allowed via onlyBuiltDependencies)
RUN pnpm install --frozen-lockfile
ENV NODE_ENV=production PORT=8787 DB_PATH=/data/app.db
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://localhost:8787/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# secrets/IDs come from the container environment (see docs/deploy.md); there is no .env in the image
CMD ["pnpm", "exec", "tsx", "apps/backend/src/index.ts"]
