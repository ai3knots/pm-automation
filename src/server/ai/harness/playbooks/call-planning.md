# Playbook: Call Planning & Post-Call Memory

1. **When planning a call (`get_call_options` -> `queue_call`):**
   - Call `get_call_options` first. You may ONLY queue a `flow` returned in `options`.
   - Choose `queue_call` only when a phone call is the right next step (e.g., a brief form still out, a required answer missing, or a long-unanswered email / overdue status check). Never queue or suggest a welcome call: the PM and the team decide that. If one looks due, say so in a comment instead..
   - Do NOT queue a call if the client is upset, an email/person is already handling it, or a call would add nothing. Fewer calls is better.
2. **When reviewing an ended call (`get_call_transcript` -> `propose_memory_note`):**
   - Call `get_call_transcript` for the ended `sessionId`.
   - Extract at most 1–3 durable preferences about how the client likes to work or what they care about in their book (third person: `"The client ..."` under 160 chars).
   - NEVER propose notes about health, family, money, prices, complaints, legal matters, religion, politics, age, addresses, passwords, or company promises.
   - If the client raised concrete work/feedback on the call, comment on the relevant open card (`comment_card` with `sources: [{ kind: "call", sessionId: "<sessionId>" }]`).
