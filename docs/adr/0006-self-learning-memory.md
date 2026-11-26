# Memory learns from use, not only from saves

Until now memory grew only when the model called `memory_save` or a tidy pass ran (after a clear or 10 quiet minutes), and nothing ever shrank. The assistant also had nowhere to keep what it learned about *how* to help (the user's corrections), so it repeated the same mistakes in every new thread. Self-learning memory adds four things, all still plain markdown or derived files (SPEC §9):

1. **Lessons.** `memory\LESSONS.md` is a fourth core file (`# Lessons`, one `- ` line each), shown in `<winku_memory>` as `<lessons>` with a 1,200-character budget and cut after the goals. `memory_save` gets `kind: "lesson"` with the same `replaces` / empty-content removal as profile lines. Tidy gets a `lessons` op list (same add/replace/remove shape) and is told to turn corrections and redirections into lessons, at most 15 kept.
2. **Earlier tidy.** Besides clear and idle, a tidy runs once a reply settles when 6 user messages have arrived since the thread's last pass (reason `turns`), with the same 40-character floor. The system prompt tells the model to save unasked on lasting facts, decisions and corrections.
3. **Usage counts.** `engine\memory-usage.json` maps note id → `{ recalled, used, lastRecalled, lastUsed }`. A note is *recalled* when it goes into `<recalled_memories>`; it is *used* when the settled reply shares at least two of the note's distinctive keywords (`recall.keywords`) that are not in the user's message. Ranking multiplies a note's score by `1 + 0.25 × min(used, 4) / 4`, and by 0.85 when `recalled ≥ 3` and `used = 0`. Ids follow text, so a merged or rewritten note starts with the summed counts of the notes it replaced.
4. **Consolidation.** A pass on the Quick actions model (reason `consolidate`), at most once every 7 days after a successful tidy, or from Settings. It is shown the notes topic by topic (id, date, important, recalled/used, last used, body cut to 400 characters; `threads.md` left out), in batches of about 12,000 characters, and returns `{ "merge": [{ "ids": [...], "topic", "title", "content" }], "rewrite": [{ "id", "title", "content" }], "forget": [{ "id" }] }`. The engine enforces the forget rule itself (not important, dated 90+ days ago, not recalled in 90 days) and drops ops naming unknown ids. Before writing, every topic file it touches is copied to `engine\memory-consolidate\<timestamp>\`; Undo restores those copies when the files still match what the pass wrote. Each pass is logged to `engine\memory-consolidate.jsonl`.

`settings.memory.learn` (sent as `memoryLearn`, default true) turns off lessons from tidy, the `turns` tidy and automatic consolidation; Settings can still run tidy and consolidation by hand.

## Considered options

- **Ask the model which recalled notes it used** (a tag in the reply). More exact, but it adds tokens and another hidden tag to every reply. The keyword overlap is free and good enough for ranking.
- **Lessons as notes under a `lessons` topic.** Notes are only recalled when a message relates to them, but a lesson like "be brief in the morning" applies everywhere, so lessons belong in the always-present block.
- **Deleting stale notes without review.** Rejected: the model decides what to forget, the engine only refuses what breaks the age rule, and every pass can be undone.

## Consequences

- Tidy and consolidation spend more Quick actions tokens; `memoryLearn` off brings tidy back to its old cost.
- The usage file is not rebuildable from the markdown; losing it only resets ranking.
