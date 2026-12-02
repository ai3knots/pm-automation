# PM CRM

Client and project record for project and account managers. The current scope is in [docs/step-1-record.md](docs/step-1-record.md). The files in `draft/` are exploratory, not requirements.

**Stack:** TypeScript, Next.js (App Router), PostgreSQL, Drizzle ORM, TanStack Query, Tailwind CSS, shadcn/ui and Magic UI.

## Setup

Needs Node.js 24 and PostgreSQL 16.

1. `npm install`
2. Create two empty databases, `pm_automation` and `pm_automation_test`:
   `createdb -U postgres pm_automation` (and the same for the test database)
3. Copy `.env.example` to `.env.local` and set your PostgreSQL password.
4. `npm run db:migrate`
5. `npm run db:migrate:test`
6. `npm run db:seed` (optional: three made-up sample projects)
7. `npm run dev`, then open http://localhost:3000

On Windows, `createdb` is in `C:\Program Files\PostgreSQL\16\bin`. pgAdmin can create the databases too.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Start the app |
| `npm run build` | Production build |
| `npm run lint` | Lint |
| `npm run typecheck` | Type check |
| `npm run test:db` | Check database guarantees (uses the test database) |
| `npm run db:generate` | Create a migration after editing `src/db/schema.ts` |
| `npm run db:migrate` | Apply migrations |
| `npm run db:studio` | Browse the database |

## UI components

- shadcn/ui: `npx shadcn@latest add <name>`
- Magic UI: `npx shadcn@latest add @magicui/<name>`
