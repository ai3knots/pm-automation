# One image for the whole CRM. The same build runs as the web app, the background
# worker, or the one-off database migration; docker-compose.yml picks which.
FROM node:24-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS deps
COPY package.json package-lock.json ./
# Dev dependencies stay: the worker runs through tsx and migrations through drizzle-kit.
RUN npm ci

FROM deps AS build
COPY . .
# The build only loads the code; nothing connects. Real values are given when it runs.
RUN DATABASE_URL=postgres://build:build@localhost:5432/build \
    BETTER_AUTH_SECRET=build-time-placeholder-not-used-at-run-time-0000 \
    BETTER_AUTH_URL=http://localhost:3000 \
    npm run build

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build /app ./
EXPOSE 3000
# The web app. The worker and the migration override this command.
CMD ["npm", "run", "start"]
