# Playbook: Cover Feedback & Versions

1. **Locate the existing Cover card:** Cover feedback, revision notes, and design approvals almost always belong on the existing open Cover Design card (`comment_card`), NOT a new task card.
2. **Compare versions when two files exist:** Use `list_files` to find the sent cover and the client's attached/uploaded file, then call `compare_files` with a focused question if you need to summarize visual or text differences.
3. **Thread & tag:** Read `get_card_thread` on the cover card first so you don't repeat what was already said. Post one clear, actionable `comment_card` tagging `["owner", "pm"]` and citing the `email` or `file` source ID.
4. **Stage / dates:** Only call `update_card` if there is a clear stage transition supported by facts: `todo` <-> `in_progress`, `waiting` -> `revisions` when the client asked for a change, or `waiting` -> `completed` when the client approved it as final and asked for nothing more (the PM approves these two). Never push a client-facing due date later without human approval.
