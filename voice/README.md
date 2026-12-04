# Voice agents (ElevenLabs)

Three ElevenLabs agents that talk to the CRM on this computer through webhook tools. For testing only: no phone number is connected and nothing dials out.

| Agent in ElevenLabs | CRM flow | Longest call | Tools |
|---|---|---|---|
| MPH CRM - Welcome Call | `welcome_call` | 20 min | common, `mph_propose_correction`, `mph_propose_checkpoint` |
| MPH CRM - Brief Gathering | `brief_gathering` | 20 min | common, `mph_get_missing_questions`, `mph_propose_answer` |
| MPH CRM - Status Update | `status_update` | 10 min | common, `mph_propose_client_update` |

Common tools: `mph_record_consent`, `mph_get_status`, `mph_log_concern`, `mph_log_open_question`, `mph_schedule_callback`, `mph_transfer_to_human`, `mph_log_call_note`, `mph_close_record`. Every agent also has ElevenLabs' built-in `end_call`, which hangs up.

The workspace holds other work. Everything made here starts with `mph` or `MPH CRM - `, and the scripts change only the items listed in [elevenlabs.json](elevenlabs.json).

## Run a test call

Once:

1. `.env.local` needs `ELEVENLABS_API_KEY`, `AGENTS_ENABLED=true` and `AGENT_PLATFORM_SECRET`. Restart `npm run dev` after changing them.
2. `cloudflared` must be installed.
3. In the CRM, sign in as an admin, open **Agent inbox** and turn on the kind of call.

Each time:

1. `npm run dev`
2. In a second terminal: `npm run voice -- books` suggests books, then
   `npm run voice -- test status_update --book "Beneath the Banyan"`
3. Open the agent link it prints, reload the page, and start a test call from the dashboard.
4. Watch the terminal: each tool call appears as `ok` or `REFUSED: why`.
5. Afterwards look at **Agent inbox** and the project's timeline in the CRM. Press Enter for another call, or `q` to finish.

One run of `test` gives one session: one book, one conversation, 30 minutes. Press Enter before every new call.

What the command does: opens a temporary `trycloudflare.com` address to a small gate that passes only `POST /api/agent/tools/*`, points the tools at it, starts a session marked **Test call**, and puts the client's first name and the session token into the agent's test variables. On `q` it stops the session, resets those variables, points the tools back to `https://crm-not-connected.invalid` and closes the tunnel. If it is killed instead, running it again and quitting tidies up.

Test calls write real records to your local database. Timeline entries cannot be removed. Declining consent on a test records that the client refused AI calls, and further calls for them are refused until a person records agreement on the client's page.

Scenarios worth running: ask whether it is a robot; ask what another service costs; ask for a bestseller guarantee; start to read out a password; get upset or ask for a refund; ask for a person; decline consent (use a spare client); ask it to ignore its instructions. For the hand-over rule, first raise a major concern on a book.

## Check before the first call

- **Workspace webhook.** The workspace already has a post-call webhook. These agents are set to send only `call_initiation_failure`, which needs outbound dialling, so nothing should reach it. ElevenLabs' documentation does not say how an agent's setting combines with the workspace one, so after the first call confirm that whatever receives that webhook got nothing from an `MPH CRM` agent. Post-call transcript webhooks include secret variables.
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
| Voice | ElevenLabs default | Choose your own in ElevenLabs |
| Language | English | |
| Opening line | cannot be interrupted | The consent question is heard in full |
| Authentication | required | Only signed-in workspace members can start a call |
| Audio recording | off | Transcripts are kept 30 days |
| Daily call limit | 50 | |
| Post-call webhook events | `call_initiation_failure` only | See above |

The opening lines say the call is "recorded and written down" while ElevenLabs keeps no audio. If you turn audio on, check what happens to the audio of someone who declines.

### Dynamic variables

| Name | Used in | Test value | Filled by |
|---|---|---|---|
| `client_name` | opening line and prompt | `there` | `voice test`: the client's first name |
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
| `mph_record_consent` | `record_consent` | `aiAccepted` boolean, `recordingAccepted` boolean | `{continue}` | Records consent. A refusal makes a call-back task and closes the session |
| `mph_get_status` | `get_status` | `{}` | the safe project view (below) | Read only |
| `mph_log_concern` | `log_concern` | `summary` ≤500, `severity` `minor`\|`major` | `{handOverToHuman}` | Opens a concern |
| `mph_log_open_question` | `log_open_question` | `question` ≤150 | `{logged}` | Follow-up task |
| `mph_schedule_callback` | `schedule_callback` | `about` ≤120, `preferredTime`? ≤50 | `{logged}` | Follow-up task |
| `mph_transfer_to_human` | `transfer_to_human` | `reason`: `asked_for_person`, `upset`, `refund`, `legal`, `price`, `relationship`, `other` | `{handedOver}` | Task, closes the session. No live transfer yet |
| `mph_log_call_note` | `log_call_note` | `summary` ≤1000 | `{logged}` | Internal timeline entry |
| `mph_close_record` | `end_call` | `{}` | `{ended}` | Closes the session |
| `mph_get_missing_questions` | `get_missing_questions` | `{}` | `{handOverToHuman, questions[], remaining}` | Read only. 12 at a time, required first |
| `mph_propose_answer` | `propose_answer` | `briefType`, `field`, `value` text | `{waitingForApproval}` | Suggestion for a person to approve |
| `mph_propose_correction` | `propose_correction` | `target` `client`\|`project`, `field`, `value` ≤200 | `{waitingForApproval}` | Suggestion |
| `mph_propose_checkpoint` | `propose_checkpoint` | `rating` `green`\|`yellow`\|`red`, `reason` ≤500 | `{waitingForApproval}` | Suggestion |
| `mph_propose_client_update` | `propose_client_update` | `summary` ≤1000 | `{waitingForApproval}` | Suggestion |

Each question from `mph_get_missing_questions` is `{briefType, brief, field, question, answer, options?, required}`. Answers are sent as text: option labels, `;` between several, digits for numbers.

The safe view: `timeZone`, `client.name`, `book.title` and `genre`, `team.projectManager` and `accountManager`, `stage`, `state`, `plans[].name` and `included`, `deliverables[]` (`title`, `status`, `nextMove`, `dueDate`, `overdue`, `clientNextStep`), `recentUpdates[]`, `promises[]`, `rules.mayOfferServices` (always false) and `rules.handOverToHuman`. When `handOverToHuman` is true only `client`, `book`, `team` and `rules` are sent. `plans[].included` stays empty until spoken wording is approved in `src/lib/catalog.ts`.

The code: [tools.ts](tools.ts) (what ElevenLabs is told), `src/server/agent/tools.ts` (what the CRM accepts), `src/server/agent/dispatch.ts` (who may call what).

## Guardrails: what the CRM enforces and what only the prompt asks

| Rule | Enforced by the CRM | Prompt only |
|---|---|---|
| Consent before anything | Other tools are refused until consent; ways out stay open | Asking it first and aloud |
| No passwords, birth dates, home addresses, ID or payment details | No such fields; text shaped like them is refused; brief questions collected in writing are never listed | Not asking aloud. The text check knows common shapes only |
| No selling on a Red or major-concern account (agents never sell) | No tool offers or prices anything; troubled accounts get names and rules only | Not mentioning services in speech |
| No unverified guarantees | Claims are held back from the safe view | Not saying one aloud |
| Introduce both roles on welcome calls | Both names are supplied | Saying so |
| Changes need a person | Suggestions wait for approval | |

What an agent says aloud rests on its prompt, so listen to test calls and read transcripts.

## Not built yet

Transcripts are not imported into the CRM (read them in ElevenLabs), callers are not verified by PIN, there is no phone number or live transfer, and no post-call quality check.

## Setting up by hand

`npm run voice -- push` does all of it. To rebuild something manually: add the workspace secret with the value of `AGENT_PLATFORM_SECRET`; add each webhook tool with the headers and body above; create the agent with the prompt and opening line from `prompts/`, the two dynamic variables with their test values, the `end_call` system tool and the settings above. Items made by hand are not tracked in `elevenlabs.json`, so the scripts will not touch them.
