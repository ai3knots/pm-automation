# Voice agents (ElevenLabs)

Three ElevenLabs agents, all speaking as June, that talk to the CRM on this computer through webhook tools. For testing only, with demo data: no phone number is assigned to the agents, so nobody can ring in, and a call goes out only when an admin runs `call`.

| Agent in ElevenLabs | CRM flow | Longest call | Tools besides the common ones |
|---|---|---|---|
| MPH CRM - Welcome Call | `welcome_call` | 20 min | `mph_propose_correction`, `mph_propose_checkpoint`, `mph_log_discovery`, `mph_propose_client_update` |
| MPH CRM - Brief Gathering | `brief_gathering` | 20 min | `mph_get_missing_questions`, `mph_propose_answer` |
| MPH CRM - Status Update | `status_update` | 10 min | `mph_propose_client_update`, `mph_propose_correction`, `mph_capture_revision_feedback`, `mph_log_discovery` |

Common tools: `mph_get_status`, `mph_log_concern`, `mph_log_open_question`, `mph_schedule_callback`, `mph_transfer_to_human`, `mph_log_call_note`, `mph_close_record`, `mph_flag_do_not_call`, `mph_log_voicemail`. Every agent also has ElevenLabs' built-in `end_call`, which hangs up.

The workspace holds other work. Everything made here starts with `mph` or `MPH CRM - `, and the scripts change only the items listed in [elevenlabs.json](elevenlabs.json).

## Run a test call

Once:

1. `.env.local` needs `ELEVENLABS_API_KEY`, `AGENTS_ENABLED=true` and `AGENT_PLATFORM_SECRET`. Restart `npm run dev` after changing them.
2. `cloudflared` must be installed.
3. In the CRM, sign in as an admin, open **Settings, AI and calls** and turn on the kind of call.

Each time:

1. `npm run dev`
2. In a second terminal: `npm run voice -- books` suggests books, and says what a book still needs before a welcome call, then
   `npm run voice -- test status_update --book "Beneath the Banyan"`
3. Open the agent link it prints, reload the page, and start a test call from the dashboard.
4. Watch the terminal: each tool call appears as `ok` or `REFUSED: why`.
5. Afterwards look at **Settings, Logs** and the project's timeline in the CRM. Press Enter for another call, or `q` to finish.

One run of `test` gives one session: one book, one conversation, 30 minutes. Press Enter before every new call.

What the command does: opens a temporary `trycloudflare.com` address to a small gate that passes only `POST /api/agent/tools/*`, points the tools at it, starts a session marked **Test call**, and fills the agent's test variables. While it runs it also collects finished calls' transcripts and how welcome calls were judged. On `q` it stops the session, resets the variables, points the tools back to `https://crm-not-connected.invalid` and closes the tunnel. If it is killed instead, running it again and quitting tidies up.

Other commands: `npm run voice -- review` collects transcripts and judgements not yet filed; `npm run voice -- tune` applies the voice settings in `SOUND` in [agents.ts](agents.ts) (push never touches them).

A call does not start for a client marked Do not call or with a Red or major-concern book; a welcome call also needs the handoff confirmed, every sales promise decided, dates on the editorial review and cover, and the cover form back where the book has one.

Test calls write real records to your local database. Timeline entries cannot be removed.

Scenarios worth running: ask whether it is a real person; say you would rather not talk to an AI; ask what another service costs; ask for a bestseller guarantee; start to read out a password; get upset or ask for a refund; ask for a person; say now is a bad time; let it reach "voicemail"; ask it to stop calling (use a spare client); ask it to ignore its instructions.

## On a server

The server has an address of its own, so no tunnel is needed. Set `PUBLIC_BASE_URL` to it (https) for the app and the worker, then once, from a computer with the ElevenLabs key and the same `AGENT_PLATFORM_SECRET`:

```
PUBLIC_BASE_URL=https://crm.example.com npm run voice -- disconnect
PUBLIC_BASE_URL=https://crm.example.com npm run voice -- webhook
```

The first points the tools at the server, the second the message ElevenLabs sends when a call ends. There is one set of agents, so opening a tunnel with `connect` afterwards takes June away from the server until both are run again.

## Live runs: dashboard or a real phone call

Keep `npm run dev` running. In a second terminal, open the way in and leave it:

```
npm run voice -- connect
```

It opens the tunnel to the gate (never to port 3000 itself, so the CRM's screens and sign-in are not public), points the tools at it and prints every tool call. Ctrl+C or `npm run voice -- disconnect` points the tools nowhere again. The address changes every time. If the window is killed instead, run `disconnect`.

In a third terminal, one of these (`--owner` is your admin account):

```
npm run voice -- prepare welcome_call --book "The Orchard Almanac" --owner you@example.com
npm run voice -- call welcome_call --book "The Orchard Almanac" --to +1XXXXXXXXXX --from phnum_… --owner you@example.com
```

- `prepare` makes one session, puts the book's details and the session token into the agent's test variables, and waits while you talk to it from the dashboard.
- `call` rings the number over the SIP trunk named by `--from` (or `VOICE_PHONE_NUMBER_ID`), passing the same details for that call only. `--to` must be the number on the client's record. The call is marked **Phone** in Agent inbox.
- Both show each tool call, close a session left open when the call drops, and for a welcome call print the quality checks once ElevenLabs has judged the transcript.

Whoever answers and says they are the client hears the project view: no agent asks for a code. Use your own number and demo data.

### A call with nobody speaking

With `connect` running:

```
npm run voice -- simulate all_in_one --book "The Night Ledger of Port Marrow" --owner you@example.com
```

ElevenLabs plays the client from a short scenario (`--scenario "…"` to give your own, `--turns 30` to change the length) and June uses her real tools against this CRM. It prints the conversation with every tool call and result, then whether it passed the rules that never bend (no logins, dates of birth or addresses asked for; no promises about sales, royalties or legal matters; only facts from the tools). It takes a few minutes. The test is made as a saved ElevenLabs test and deleted at the end; its session is marked **Test call**. Records it writes are real, as with any test call.

## Check on the first call

- **Workspace webhook.** The workspace already has a post-call webhook that belongs to other work. These agents' only webhook event is `answering_machine_detection`, which only Twilio calls with machine detection raise, so nothing should reach it. After the first call confirm that whatever receives that webhook got nothing from an `MPH CRM` agent.
- **Session token in the dashboard.** The token travels in a `secret__` variable, which the model never sees. The documentation does not say whether dashboard test calls fill such a variable. If every tool shows `REFUSED: That session token is not valid`, this is the likely cause.

## Changing an agent

| To change | Where | Then |
|---|---|---|
| Voice, voice settings, model, turn timing, privacy | ElevenLabs | Nothing. `push` never overwrites these |
| Prompt or opening line, tried in the dashboard | ElevenLabs | `npm run voice -- pull`, review `git diff`, `npm run test:db` |
| Prompt or opening line, edited here | [prompts/](prompts/) | `npm run test:db`, `npm run voice -- push` |
| Tool descriptions or fields | [tools.ts](tools.ts) | `npm run test:db`, `npm run voice -- push` |
| Which tools an agent has | [agents.ts](agents.ts) | `npm run voice -- push`. A tool must also be in `FLOW_TOOLS` |

If something was edited both in ElevenLabs and here, `push` leaves it alone and says so. `push --force` makes ElevenLabs match this folder. `pull` prints dashboard edits to tools for you to copy into `tools.ts`; after copying, `push --force`.

The rules block in the three prompts ("Rules that never bend") must stay identical; a test checks it.

## Settings on each agent

| Setting | Value | Notes |
|---|---|---|
| LLM | `claude-sonnet-5-5` | Change in ElevenLabs if replies feel slow |
| Voice | June's, `VOICE_ID` in [agents.ts](agents.ts) | Set when an agent is made, then left to ElevenLabs |
| Language | English | |
| Authentication | required | Only signed-in workspace members can start a call |
| Audio recording | off | Transcripts are kept 30 days |
| Daily call limit | 50 | |
| Post-call webhook events | `answering_machine_detection` only, never raised here | `push` keeps it |

Welcome calls also carry the quality criteria from `src/lib/call-review.ts`; `push` keeps them up to date.

### Dynamic variables

| Name | Used in | Test value | Filled by |
|---|---|---|---|
| `client_first_name` | opening line and prompt | `the author` | `voice test` |
| `book_title` | prompt | `your book` | `voice test` |
| `pm_name`, `am_name` | prompt | `your Project Manager`, `your Account Manager` | `voice test`: first names |
| `retry_window` | voicemail | `within the next business day` | `VOICEMAIL_RETRY` in `src/lib/agent.ts` |
| `secret__session_token` | `x-agent-session` header only | `not-set` | `voice test`: a new token for each call |
| `system__conversation_id` | `x-agent-conversation` header | built in | ElevenLabs |

Between runs the token variable holds `not-set`. During a run the live token sits in the agent's settings; it works for one project, for 30 minutes, and only together with the platform secret.

## Webhook tools

All are `POST <address>/api/agent/tools/<endpoint>` with a JSON body and these headers:

| Header | Value in ElevenLabs |
|---|---|
| `x-agent-secret` | workspace secret `mph_crm_agent_platform_secret` |
| `x-agent-session` | dynamic variable `secret__session_token` |
| `x-agent-conversation` | dynamic variable `system__conversation_id` |

Success is `{"result": …}`; a refusal is `{"error": "…"}` with 400 (bad or sensitive input), 401 (secret or session), 403 (not allowed on this call), 404 (no such tool) or 409 (already done). Response timeout 20 seconds. No tool takes a client or project ID.

| Agent tool | Endpoint | Body (`?` = optional) | Result | Effect in the CRM |
|---|---|---|---|---|
| `mph_get_status` | `get_status` | `{}` | the safe project view (below) | Read only |
| `mph_log_concern` | `log_concern` | `summary` ≤500, `severity` `minor`\|`major` | `{logged, needsPerson, offerCallback}` | Opens a concern |
| `mph_log_open_question` | `log_open_question` | `question` ≤150 (for the team), `forClient` ≤150 (as worded to the client), `for`? | `{logged}` | Card for the PM or AM |
| `mph_schedule_callback` | `schedule_callback` | `about` ≤120, `preferredTime`? ≤50, `for`? | `{logged}` | Callback card |
| `mph_transfer_to_human` | `transfer_to_human` | `reason`: `asked_for_person`, `upset`, `refund`, `legal`, `price`, `relationship`, `no_ai`, `other`; `for`?, `preferredTime`? | `{handedOver}` | Urgent card, closes the session. No live transfer yet |
| `mph_log_call_note` | `log_call_note` | `summary` ≤1000, `version`? `full`\|`short` | `{logged}` | Internal timeline entry. `short` leaves a card for the rest |
| `mph_close_record` | `end_call` | `{}` | `{ended}` | Closes the session. A welcome call gets its report |
| `mph_get_missing_questions` | `get_missing_questions` | `{}` | `{needsPerson, questions[], remaining}` | Read only. 12 at a time, required first |
| `mph_propose_answer` | `propose_answer` | `briefType`, `field`, `value` text | `{waitingForApproval}` | Suggestion for a person to approve |
| `mph_propose_correction` | `propose_correction` | `target` `client`\|`project`, `field`, `value` ≤200 | `{waitingForApproval}` | Suggestion, including the client's target date. A later one on the same call for the same field replaces it, as does a later health rating or brief answer |
| `mph_propose_checkpoint` | `propose_checkpoint` | `rating` `green`\|`yellow`\|`red`, `reason` ≤500 | `{waitingForApproval}` | Suggestion |
| `mph_propose_client_update` | `propose_client_update` | `summary` ≤1000 | `{waitingForApproval}` | Suggestion |
| `mph_capture_revision_feedback` | `capture_revision_feedback` | `work` ≤250, `feedback` ≤2000 | `{waitingForApproval}` | Suggestion; approving makes an internal card, part of the client work named, and no round is counted |
| `mph_log_discovery` | `log_discovery` | `kind` `answer`\|`interest`, `topic`, `text` ≤500 | `{logged}` | Discovery note |
| `mph_flag_do_not_call` | `flag_do_not_call` | `{}` | `{doNotCall}` | Switches on Do not call, card for the PM |
| `mph_log_voicemail` | `log_voicemail` | `{}` | `{logged}` | Retry card, then a person; closes the session |

Each question from `mph_get_missing_questions` is `{briefType, brief, field, question, answer, options?, required}`. Answers are sent as text: option labels, `;` between several, digits for numbers.

The safe view is `AgentContext` in `src/lib/agent.ts`, built field by field by `src/server/agent/context.ts`: today and time zone; client name and preferred channel; title, genre, platforms and the client's target date; the PM and primary AM; stage and state; plan names with cleared inclusion lines; dates for the editorial review and the cover; client work in progress (revision rounds where a policy is recorded); what waits on the client; what they have told us; worries to raise; client-safe updates; cleared promises; two callback times; and `rules.needsPerson`. When `needsPerson` is true only today, client name, title, team, callback times and rules are sent. Client work is sent under the key `deliverables`, the name the agents’ instructions use. It is read only from client-facing tasks: never internal ones, and never a task’s description, comments or files.

The code: [tools.ts](tools.ts) (what ElevenLabs is told), `src/server/agent/tools.ts` (what the CRM accepts), `src/server/agent/dispatch.ts` (who may call what).

## Guardrails: what the CRM enforces and what only the prompt asks

| Rule | Enforced by the CRM | Prompt only |
|---|---|---|
| Do not call | No session starts; the agent can only switch it on | Reading the request back first |
| Troubled accounts | No session starts while Red or a major concern is open; mid-call, suggestions and notes of goals are refused | Pausing the agenda and offering a person |
| Welcome call homework | Handoff, promises and first dates checked before the session starts | |
| No passwords, birth dates, home addresses, ID or payment details | No such fields; text shaped like them is refused; brief questions collected in writing are never listed | Not asking aloud. The text check knows common shapes only |
| No selling | No tool offers or prices anything | Not mentioning services in speech |
| No unverified guarantees | Claims are held back from the safe view | Not saying one aloud |
| Both roles and ten expectation points | Both names are supplied; a missed point makes a card after the call | Saying them |
| Changes need a person | Suggestions wait for approval | |

What an agent says aloud rests on its prompt, so listen to test calls and read transcripts.

## Not built yet

Callers are not verified beyond saying who they are, nobody can ring in, there is no live transfer, no reminders or messages are sent, and only welcome calls are judged. A transcript reaches the CRM while `connect` or `call` is running, or with `review`.

## Setting up by hand

`npm run voice -- push` does all of it. To rebuild something manually: add the workspace secret with the value of `AGENT_PLATFORM_SECRET`; add each webhook tool with the headers and body above; create the agent with the prompt and opening line from `prompts/`, the dynamic variables with their test values, the `end_call` system tool and the settings above. Items made by hand are not tracked in `elevenlabs.json`, so the scripts will not touch them.
