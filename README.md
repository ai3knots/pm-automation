# PM CRM

Client and project record for project and account managers.

The `docs/` and `draft/` folders hold confidential source material and scope notes. They are kept locally and **never committed**.

**Stack:** TypeScript, Next.js (App Router), PostgreSQL, Drizzle ORM, Better Auth, TanStack Query, Tailwind CSS, shadcn/ui and Magic UI.

## Setup

Needs Node.js 24 and PostgreSQL 16.

1. `npm install`
2. Create two empty databases, `pm_automation` and `pm_automation_test`:
   `createdb -U postgres pm_automation` (and the same for the test database)
3. Copy `.env.example` to `.env.local`, set your PostgreSQL password and generate `BETTER_AUTH_SECRET` (the command is in the file).
4. `npm run db:migrate`
5. `npm run db:migrate:test`
6. `npm run db:seed` (optional: three made-up sample projects)
7. `npm run staff:create` to make your first admin account
8. `npm run dev`, then open http://localhost:3000

On Windows, `createdb` is in `C:\Program Files\PostgreSQL\16\bin`. pgAdmin can create the databases too.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Start the app |
| `npm run build` | Production build |
| `npm run lint` | Lint |
| `npm run typecheck` | Type check |
| `npm run test:db` | Test database guarantees, business rules and sign-in (uses the test database) |
| `npm run staff:create` | Create a staff account, or reset an existing one's password |
| `npm run db:generate` | Create a migration after editing `src/db/schema.ts` |
| `npm run db:migrate` | Apply migrations |
| `npm run db:studio` | Browse the database |

## Access

- There is no public sign-up. Admins add staff on the Staff page, and staff change their own password on the Account page.
- Project status (`/api/projects/[id]/status`) must stay safe to read to a client: no internal next steps, tasks or internal timeline entries.
- Every signed-in staff member can view and edit all clients and projects. Only admins manage staff.
- Pages call `requireStaff()` and API routes use `route()`. Every new page or route must do the same.

## Sensitive data

- Never add columns or brief fields for account passwords, dates of birth, home addresses or ID or payment details.
- The timeline cannot be edited or deleted. Put client-supplied content on it only if it must be kept for good.
- Plan terms and list prices are in `src/lib/catalog.ts`. A purchase copies them, so later edits do not change past sales.

## Layout

| Folder | Contents |
|---|---|
| `src/server` | Business rules. API routes and pages both go through these |
| `src/app/api` | The API the screens use, and that agents will use later |
| `src/auth` | Sign-in and sessions |
| `src/db` | Schema and connection |

## UI components

- shadcn/ui: `npx shadcn@latest add <name>`
- Magic UI: `npx shadcn@latest add @magicui/<name>`
