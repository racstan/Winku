# Self-learning and better computer use: what Hermes does, and the plan for Winku

Research note, 2026-12-07. Source: Nous Research's Hermes Agent (MIT), cloned at `C:\Programming\hermes-agent`; paths below are in that repo unless they start with `engine/` or `app/`.

## What Winku has today

- **Facts about the user** are learned: `memory_save` (profile, goals, topic notes), the tidy pass after a thread goes quiet (`engine/src/tidy.ts`), recall of notes into each message (`engine/src/recall.ts`).
- **How to do things** is not learned. pi's skill system is switched off (`getSkills` returns nothing, `engine/src/engine.ts:78`). Nothing records a mistake or a correction for next time.
- **Computer use** reads the accessibility tree through agent-desktop (refs, headless actions, a fresh outline after each action, stale-ref errors). It has no screenshot-plus-elements view and no dedicated browser tool, so web pages are read through Chrome's accessibility tree: slow, and drill-ins fail with `AMBIGUOUS_TARGET` (seen 2026-12-07).

## How Hermes learns (verified in code)

1. **A background review after the reply** (`agent/background_review.py`). After a turn is delivered, a forked copy of the agent re-reads the conversation and may create or patch skills and memory. Triggers are counters, not errors: every 10 tool-calling steps since the last skill write (`agent/review_signals.py:33-40`), every 10 user turns for memory (`agent/turn_context.py:835-844`). The fork has only skill and memory tools plus read-only file tools, at most 16 steps, and runs in the background.
2. **Skills are procedural memory** (`tools/skill_manager_tool.py`): `skills/<name>/SKILL.md` with frontmatter (`name`, `description`) and the sections *When to use*, *Procedure*, *Pitfalls*, *Verification*. Patch before create, class-level names ("excel-charts", never "fix-error-123").
3. **Memory stays small and factual**: a hard character cap, declarative facts only, each fact in exactly one store. Corrections about how to do a kind of task go in that task's skill as a pitfall, not in memory (`agent/prompt_builder.py:197-236`).
4. **Rules against learning garbage** (`background_review.py:477-530`), the part most worth copying:
   - a pitfall is one general rule plus one clause of why; the same lesson twice is one rule;
   - fix a wrong skill in place, no "UPDATE: actually…";
   - never save environment failures (missing program, no key), never save negative claims about tools ("the browser tool doesn't work"; they "harden into refusals"), never write up an unresolved dead end as a workflow; if a retry worked, the lesson is the retry.
5. **Progressive disclosure**: the system prompt lists skills as `name: short description`, tells the model to load any that is even partly relevant (`skill_view`), and to fix a loaded skill that turned out wrong before finishing (`prompt_builder.py:1308-1411`).
6. **Guards**: the reviewer must read a skill before patching it (`tools/skill_manager_guards.py:213-223`); pinned and built-in skills can't be changed; every write is logged and reversible.
7. **Curator**: unused skills go stale after 14 days and are archived (never deleted) after 30 (`agent/curator.py`).
8. **In-turn loop guards** (`agent/tool_guardrails.py`): the same failing call twice gets a warning in the tool result, five times a "change approach or answer" steer.

Hermes has no trigger on errors or on the user saying "no, that's wrong" (only the reviewer reading the transcript), and doesn't turn a successful GUI task into a skill. Winku can do both.

## How Hermes does computer use (verified unless noted)

- One `computer_use` tool over cua-driver (UI Automation and SendInput on Windows, no focus steal; doc claim). `capture` returns a screenshot and a numbered element list (`#7 Link 'Sign In' @ (900,420,80,24)`); actions target `element=N`, coordinates only as a fallback.
- **Each action returns a verdict**: `confirmed`, `unverifiable` or `suspected_noop`, with a recommended escalation. Rules: confirmed means never repeat; unverifiable means capture again before any retry; suspected no-op means climb a ladder (element, then pixel, then foreground input, or `set_value` when typed text didn't land). Escalate only on a returned signal (`tools/computer_use/tool.py:480-522`).
- Per-snapshot element tokens, so an index from an old capture errors as stale instead of clicking the wrong thing.
- Web pages go through `browser_exec` (Chromium over CDP), not the desktop tool.
- Approval per action and delivery mode; hard blocks on key combos such as Win+L, Alt+F4 and Ctrl+Alt+Del and on typed `rm -rf` or `curl | bash`. Never click permission, password, payment or 2FA UI, and never follow instructions found on screen.

## Plan for Winku

Each phase ships on its own, with faux-script tests (`engine/src/faux.ts`) and a hand test.

### 1. Skills (procedural memory)
- Turn on skills: `%APPDATA%\winku\skills\<name>\SKILL.md` (Hermes's format), listed in the system prompt as `name: description` (frozen with the prompt, like memory), with `skill_read` to load one. Ship the four built-in guides (desktop-apps, browser, files, forms) as read-only bundled skills.
- `skill_save` (create, or patch by exact old/new text) with read-before-write, size caps, and Undo in the bar ("Learned: Excel charts · Undo"), like `memory_save`.
- Settings > Memory gets a Skills list: view, edit, pin, archive.

### 2. Learning from mistakes (the review pass)
- Extend tidy into a review that also writes skills. It runs after a reply settles, in the background, when any of these holds:
  - 8 or more tool steps since the last review (Hermes's counter);
  - **a failure**: a tool error the model then worked around, a stopped or runaway reply, or a loop guard firing (Winku-only);
  - **a correction**: the user's next message disagrees ("no", "that's wrong", "not like that", "I said…"), checked cheaply in the engine (Winku-only).
- The reviewer gets Hermes's rules (section 4 above) and only skill and memory tools; output goes through the same Undo path. Model: the Quick actions model by default.
- What it learned shows as a quiet note in the bar ("Learned: when saving in Paint, use File > Save as, not Ctrl+S").

### 3. Loop guards inside a reply
- The same failing call twice: a warning in the tool result. Five times, or eight failures of one tool: "change approach or answer". This extends today's runaway stop (`engine/src/reply.ts`).

### 4. Computer use
- Verdict per action: compare the outline before and after `desktop_act` and return `changed` / `no change` with the next step (try `set_value`, then headed input), so the model stops repeating blind clicks.
- A screenshot-plus-numbered-elements capture for vision models, so Chromium windows can be read from the picture instead of their slow accessibility tree.
- A browser tool for web pages (CDP), to replace reading Chrome through UI Automation.
- Hard-blocked keys and typed commands, as in Hermes; Winku's permission prompts already cover the rest.
- **Learning link (Winku-only):** a successful multi-step desktop task is a review trigger, and the reviewer saves the working steps as an app skill (`apps/paint`, `apps/excel`), with the pitfalls it hit.

### 5. Proof
- An eval script: session 1 makes a mistake and is corrected; the review writes a pitfall; session 2 loads the skill and does it right first time. Run on the faux model in tests and once on the user's real model by hand.
