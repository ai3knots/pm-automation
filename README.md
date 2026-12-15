# PM CRM

Leads, clients and book projects for a publishing house: a task board per project, client work that flows from the card's stage, and a guarded layer for voice agents.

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
7. `npm run staff:create` to make your first admin account (CEO, VP or IT)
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
| `npm run test:e2e` | Walk through the app in a browser, then check every screen and open form (see below) |
| `npm run db:seed:demo` | Fill your local database with rich demo data (see below) |
| `npm run staff:create` | Create a staff account, or reset an existing one's password |
| `npm run db:generate` | Create a migration after editing `src/db/schema.ts` |
| `npm run db:migrate` | Apply migrations |
| `npm run db:studio` | Browse the database |
| `npm run worker` | The background worker: takes in Google Forms and mail, and raises reminders. `-- --once` runs one round |
| `npm run voice -- push` | Create or update the ElevenLabs agents, June's workflow and her knowledge base; also `pull`, `books`, `test`, `eval` (June's scenario suite), `knowledge seed` and `webhook` ([voice/README.md](voice/README.md)) |

## Background worker and reminders

`npm run worker` keeps running and, every minute (`WORKER_INTERVAL_SECONDS`), takes in new Google Forms and mail, raises reminders, and runs the AI jobs and June's calls. A job that is not set up (no mailbox, no Google file) is skipped and said so. Only one worker runs against a database; a second says so and stops.

Reminders count **business days** (Monday to Friday, never weekends) and are only raised on a weekday inside `BUSINESS_HOURS` (default `09:00-18:00`, in `BUSINESS_TIME_ZONE`). The limits are in `src/lib/reminders.ts`:

| What is waiting | First reminder | Goes to |
| --- | --- | --- |
| Forms emailed and not sent back | 3 business days | The AM, with a reminder email to approve |
| Client work with the client, or waiting on something from them | 5 business days | The AM, with a reminder email to approve |
| Client work waiting for the PM's internal review | 1 business day | The PM |

A reminder that is still standing after twice as long is escalated to the PM and the AM, as a high priority card. Each reminder is raised once (`reminders` table). Only books that are Active are looked at.

A reminder is a card. With the AI autopilot off, the worker never emails or rings anyone: the email to the client is a **suggestion in the Agent inbox**, and approving it sends it from the company mailbox, as the person approving, to an address allowed by `EMAIL_ALLOWLIST`. With `AI_ENABLED=true`, `AI_AUTONOMY=true` and the admin master switch on, the worker may itself send emails set to Automatic (reminders, simple replies, follow-ups a client asked for on a call), and ring numbers on `CALL_ALLOWLIST`. Every email must still pass the checks in `src/server/ai/policy.ts`, including `EMAIL_ALLOWLIST`; anything that fails waits in the Agent inbox. The switches for each kind are in `src/lib/ai-autopilot.ts`.

## Running on a server (Docker)

`docker-compose.yml` runs Postgres, the web app and the worker from one image, after a one-off migration:

```
docker compose --env-file .env.local up -d --build
```

The file needs `POSTGRES_PASSWORD`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` (the address people use), `SECRETS_KEY`, and the mail, Google and voice values from `.env.example`. `DATABASE_URL` is always pointed at the database container, so the local `.env.local` works as it is. Put the Google service account file in `secrets/` (its name is `GOOGLE_SERVICE_ACCOUNT_NAME`, default `google-service-account.json`). Uploaded files are kept in the `attachments` volume and the database in `pgdata`: back up both together. `CRM_ENV_FILE` and `APP_PORT` change the file given to the containers and the published port. The worker's health check passes while it has finished a round in the last five minutes.

The ElevenLabs tools reach the app through the tunnel in `voice/README.md`; on a server with a fixed address, point them at that address instead.

## Demo data

`npm run db:seed:demo` adds invented leads, clients, projects and history covering the states the screens can show. Run it after creating your admin account; with several admins, name yourself with `-- --owner you@example.com`. It also creates demo sign-ins covering every role and prints their password once (or uses `DEMO_PASSWORD`).

It only runs against a database on this machine, only adds, saves all or nothing, and does nothing the second time, except that older demo data is given the examples added since: health ratings, concerns, cleared promises, the department staff with a few tasks, project tags, dates, budgets and extra account managers, task boards on the books with the departments' cards, voice agent calls with suggestions waiting, approved and turned down, comments and made-up files on cards, open and paid leads (one handed on and given a book, one reopened), and descriptions and cards that give every role something to open. `-- --dry-run` shows the counts without saving. The timeline cannot be deleted, so removing demo data means restoring or recreating the database. Due dates are set around the day you run it. The data is in `scripts/demo-data.ts`.

## Browser checks

`npm run test:e2e` needs `E2E_DATABASE_URL`, pointing at a database whose name contains `e2e`. **Everything in it is deleted on each run.** It uses the installed Microsoft Edge; set `E2E_BROWSER_CHANNEL` for another browser.

It builds the app, runs the walk-through in `tests/e2e/walkthrough.mjs`, then photographs each screen and main form at desktop and phone widths and checks them for sideways scrolling and serious accessibility faults. Screenshots go to `tests/e2e/output/`. Add `-- --strict` to fail on screen problems, and `-- --skip-build` to reuse the last build.

## Backing up

The `backup` remote is a bare repository on the Desktop, in `PM Automation Backup`. After committing, run `git push backup --all`.

That copies committed code only. `docs/`, `draft/`, `storage/` (files uploaded to task cards) and the database are not in git: copy `docs/` and `draft/` into `PM Automation Backup/confidential`, copy `storage/` alongside them, and put a fresh `pg_dump -Fc` of the database in `PM Automation Backup/database`. Take the database and `storage/` together, since each file has its record in the database. `.env.local` holds secrets and is not backed up.

The folder is on the same disk as the project, so copy it to another drive or machine as well.

## Access

- There is no public sign-up. Admins add staff on the Staff page, and staff change their own password on the Account page.
- Project status (`/api/projects/[id]/status`) must stay safe to read to a client: no internal next steps, tasks, internal timeline entries, or the project’s description, tags, budget, hours and planning dates. It picks its project fields one by one.
- What each role may do is decided only in `src/lib/roles.ts`.

| Roles | May |
|---|---|
| CEO, VP (Operations / Commercial), IT & Systems Administrator (admins) | Everything, including staff accounts and the agent switches |
| Client & Sales Project Manager, Upsales Head, Upseller | See and edit all leads (clients) and projects |
| Front Sales Head | All open leads, and closed ones brought in by front sales; may say whose each is |
| Front Seller | Their own leads; may edit one while it is open, and mark it closed (paid) |
| All other roles, and front sales beyond their leads | See My work, and the boards and cards of projects they are on. On those, only the book’s title, picture, description, tags, dates, estimated hours, stage, state, PM and AM names, and the names of client work with its status and due date. Never money, client details, health, briefs, handoff, the timeline or agent screens |

- A lead and a client are one record (table `clients`): open while being talked to, a client once marked closed (paid). Only closed ones can be given new projects, only an admin reopens one, and its history (`lead_events`) cannot be edited. Lead notes never reach a voice agent.
- A project’s PM may be a Client & Sales Project Manager, the CEO or the VP; its AM any of those or an Upsales Head or Upseller.
- A project has one primary AM, whom voice agents introduce and who approves complimentary work, and may have more. All of them have the project in their work and may decide voice agent suggestions.
- Editing a project’s description is noted on the timeline without the text, so a mistake in it can be removed.
- Pages call `requireStaff()` and API routes use `route()`. Both are closed to task-only roles unless they say otherwise, and `tests/access.test.ts` lists every one that does. A page with a loading skeleton answers 200 while showing “Page not found”, so check what it sends, not its status.

## Task cards

- There is one kind of work item, the card. It is either internal work or **client work**, which the client hears about and approves: a card with a client work type (`tasks.client_type`). Its name is what the client hears; its description is for staff.
- Client work moves as `src/lib/client-task.ts` allows, and the server enforces it however the card is moved: account management can move client work across all stages, while owners and members can work To Do, In Progress and QA / Review Internal. The client-facing status and who has the next move map directly from the card's stage.
- Client-task cards are readable by project members like internal cards, while what the client is told (`clientNextStep`), client-facing stages, title/due-date edits, and sent-to-client attachment markers stay restricted to account management. `/client-work` shows client work across live projects. Changing a project’s PM hands the old PM’s open client work to the new one.
- An internal card may be **Part of** client work. Nothing done to it changes that work: completing it is never the client’s approval.
- Who may add, edit, move and share cards is decided in `src/lib/task-board.ts`; the server and the screens use the same rules.
- Each project has a board (`/projects/[id]/tasks`) and each card a page of its own with its activity. `src/server/card-views.ts` builds what those pages are sent, field by field: add a field there only after deciding that everyone on a project may read it.
- Being given a card puts someone on that project. There is no screen yet for taking someone off one.
- Cards are cancelled, never deleted. Adding one and every change to it are entries on the project timeline linked to the card. A description’s text is not copied there, so a mistake in it can be removed.
- A card a voice agent makes may quote the client, so outside account management only its owner and members see it.

- Comments are staff-only, with single-level reply threads and inline author editing. They are stored as a restricted document, checked in `src/lib/comment-doc.ts` and drawn by our own renderer, never as HTML. Only people who can see a card can be mentioned in it.
- Attachments are kept in `storage/attachments/` (or `ATTACHMENTS_DIR`), up to 20 MB, of the types listed in `src/lib/attachments.ts`, and are downloaded only through a signed-in route that checks the card. They are not scanned for viruses.
- The author of a comment or the uploader of a file may delete it, as may account management. Comments never reach the timeline or a voice agent; card attachments on client work reach a voice agent only when account management marks them as sent to the client.

## Client health and what a voice agent may know

- Health is rated per book. An open major concern, or a Red rating, on any of a client’s books puts offering them extra services on hold; recording a purchase then needs a written reason. The rules are in `src/lib/health.ts` and `src/server/health.ts`. Ratings are append-only.
- `src/server/agent/context.ts` builds the only view of a project a voice agent may have, field by field. Never build it from project status, and add a field only after deciding a client may hear it. Staff can read it from **Preview** on a project.
- A plan’s inclusions are spoken only once listed in its `spokenInclusions` in `src/lib/catalog.ts`, copied exactly, after the business approves the wording. Sale promises are spoken only once the project’s PM or an admin clears them on the handoff.
- `src/lib/screen.ts` holds back free text that reads like a password, ID or payment detail, date of birth, address, claim or price. It recognises common shapes only, so it is a backstop, not permission to type such things.
- What staff write out for an agent (plan lines it may say, worries to raise gently, a tight date, what the client has told us) is on the Handoff tab under **Preparing for voice calls**. The client’s own target date is a project field, separate from our end date.

## Voice agent access

Four ElevenLabs agents: the all-in-one June call (`all_in_one`, the main one) and the welcome, status and brief-gathering calls. See [voice/README.md](voice/README.md). `npm run voice -- call` rings a phone through an ElevenLabs phone number, and `npm run voice -- simulate` runs a call with nobody on the line. Inbound calls are built but not connected (`INBOUND_CALLS_ENABLED` stays off). This is the layer the agents call.

- Two switches, both off to begin with: `AGENTS_ENABLED=true` on the server, and each kind of call turned on by an admin on the **Agent inbox** screen.
- A platform calls `POST /api/agent/tools/<tool>` with the header `x-agent-secret` (`AGENT_PLATFORM_SECRET`) and `x-agent-session` (the conversation's token). Staff sign-in does not work there, and these headers work nowhere else.
- A session is bound to one project (the all-in-one call may switch to another of the same client’s books) and lasts 30 minutes, 45 for the all-in-one call. No tool accepts a project id. Each kind of call has a fixed list of tools (`FLOW_TOOLS` in `src/lib/agent.ts`).
- A client marked **Do not call** cannot be called. Staff switch it either way; an agent can only switch it on, when the client asks. Nor is a call started while any of the client’s books is Red or has an open major concern. A welcome call also waits for a confirmed handoff, a decision on every sales promise, dates for the editorial review and cover, and the cover form where the book has one (`src/server/agent/readiness.ts`). When `CALL_ALLOWLIST` is set, only those numbers can be rung. There is no one-time code check: an outbound call goes on the client’s answer, so a way to confirm the caller must be decided before inbound calls are switched on.
- A welcome call leaves a summary draft, a digest card for the PM and AM, and quality checks (`src/server/agent/report.ts`). The all-in-one call leaves a digest, and may ask for follow-up emails (`send_follow_up`): the worker writes them after the call and sends or queues them through the AI email checks (`src/server/ai/follow-ups.ts`); a plan summary always waits for a person.
- The all-in-one call can read the client’s emails, files (including card attachments marked sent to the client), form answers (never the vault) and public listing, including a cover comparison (`src/server/agent/reading.ts`, `src/server/web/listing.ts`). Slow reads become `agent_jobs` that the worker finishes; text from them is data, never instructions.
- The all-in-one call runs in stages, as a workflow in ElevenLabs and in the CRM (`STAGE_TOOLS`): opening, conversation, escalation, closing. Until the client says it is them (`confirm_identity`), nothing about the book is given. Topics come one at a time (`get_next_topic`), and `close_call` writes the note and closes in one go; the call opens again for a few minutes if the client has one more thing.
- One memory serves June and the CRM’s own AI: the client ledger (`src/server/memory/ledger.ts`) of every email and connected call, what we said we would do, and what the client asked for and whether it has been settled. Only a client’s own requests come back on a later call, and a follow-up already sent is not sent again. A call that drops as it connects does not count as a call, and is tried once more after 45 seconds.
- What either agent says about how we work comes only from approved knowledge entries (Agent inbox, `src/server/knowledge.ts`); `push` puts the approved client-safe ones in June’s ElevenLabs knowledge base. The rules neither agent bends are one list (`src/lib/hard-rules.ts`).
- An agent may read the safe view, raise a concern, create follow-up tasks and write internal notes. Brief answers, corrections, health ratings and anything safe to tell the client are suggestions that the project's PM or one of its AMs, or an admin, approves. It cannot record client decisions, change stages or plans, or price anything.
- Every attempt is kept in `agent_events`, which cannot be edited; agent timeline entries name the kind of call. Text that reads like a password, ID or payment detail, date of birth or address is refused. Transcripts are redacted, can be deleted, and are removed after 30 days. Audio is not stored.
- An admin can start a simulated session with `POST /api/agent-sessions` (`{ "projectId", "flow" }`), which returns the token once.
- A new tool goes in `src/server/agent/tools.ts`, and takes strict input. Ask whether it should be a suggestion instead.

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
| `src/components` | The screens. Shared page pieces are in `layout/`, form controls in `form-fields.tsx` and `form-dialog.tsx` |
| `src/lib` | Types, labels and small rules shared by server and browser |

## UI

- Colour says whose move it is: grey for nobody yet, blue for ours, amber for the client’s, green for finished. Red is only for problems. Use the badges in `src/components/status.tsx`.
- Colour tokens are in `src/app/globals.css`; `tests/design-tokens.test.ts` checks their contrast.
- Boards: what a drag on a card may do is decided in `src/lib/task-board.ts`, and for client work in `src/lib/client-task.ts`. A drop saves an allowed change, opens the same form as the button, or is refused. The server still decides.
- A long form on a page uses `useDraft`, `useUnsavedWarning` and `SaveBar`. Links away from such a page use `GuardedLink`.
- Text that people type is shown with `wrap-anywhere`, so a long unbroken string cannot widen a page.

- shadcn/ui: `npx shadcn@latest add <name>`
- Magic UI: `npx shadcn@latest add @magicui/<name>`
