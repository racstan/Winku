# Agent reliability: desktop and browser control

Written on 26 November 2026. Goal: make Winku's computer use reliable and fast, with no useless loops and no slow recovery. This page has three parts: what eight open-source agents do, what Winku does today, and a ranked list of fixes. Each fix says what it borrows and from where.

## The user's report

> "I told it to simply open a website then do something and then something. It was going fine but then when I moved that window away, it took so much time for the AI to complete."

## Root cause of the moved-window slowdown

Two problems combine. The first one is the main cause.

### 1. The hands-off guard can lock the agent out while the user keeps working (main cause)

How it works today:

- `app/src-tauri/src/guard.rs`: during a computer-use reply, **any** physical key, click, wheel turn or mouse movement over 8 px, **anywhere on the screen**, is "interference". It is reported at most once every 2 s (`DEBOUNCE`).
- `engine/src/tools/desktop/index.ts` (`Interference`, `withInterference`): one global flag. While it is set, `desktop_act`, `desktop_press` and `desktop_window` are refused, whatever window they target, until `desktop_observe` runs. The observe clears the flag.
- SPEC §"Hands off while it works" describes this behaviour.

What happens in the report. The user drags the browser window aside (a click and a drag, so interference), then goes on using the computer in another window. Each loop then goes:

1. The model calls `desktop_observe`, and the flag clears. On Chromium this is a snapshot with a budget of up to 15 s. When the page is bigger than the cap, a second `--skeleton` snapshot follows.
2. The model thinks about its next action. `openrouter/free` takes several seconds, sometimes tens of seconds. During that time the user moves the mouse or types (in *any* window), so the guard reports interference again within 2 s.
3. The model calls `desktop_act`. It is refused with "Look again with desktop_observe", and nothing is sent.
4. Back to 1.

Each cycle costs one refused call, two model turns and one or two Chromium snapshots, and makes no progress. It repeats for as long as the user uses the mouse or keyboard. The task only moves forward once the user happens to stay still for one whole model turn. This is a **livelock**, and it explains "it took so much time" exactly. Nothing in the engine notices the repetition, because there is no loop guard and no step budget (problem 5 below).

Fix 1 below adds a test that reproduces it in `engine/test/desktop.test.ts`: the user keeps working in another window between every look and every action. On `main`, every action in that test is refused.

### 2. A window moved behind others goes quiet (Chromium occlusion), and Winku doesn't notice

Chromium on Windows tracks native window occlusion. A window that other windows fully cover is treated as hidden. It stops painting, its timers are throttled, and its accessibility tree stops growing. agent-desktop's own Windows guide warns about this ("Covered Windows Hold First-Contact Counts Indefinitely": `agent-desktop skills get agent-desktop-windows references/chromium-and-electron.md`). When the user moves the browser "away", behind an editor for example, its snapshots come back thin or frozen. The model then concludes that the page hasn't loaded and waits, re-observes or scrolls. Winku never checks whether the target window is minimized, covered or off-screen, so the model has no way to tell.

Two small things make it worse:

- **Lost Chromium flag.** Only the shell's `screen_target` sets `chromium`. A browser window found via `desktop_windows` or `launch` (the normal path after `open <url>`) gets the 4 s budget for normal apps instead of the 15 s Chromium budget. Its first read is thin, so the model observes again.
- **Double snapshots after actions.** After every action, the fresh outline is cut at 2,500 characters. A cut outline triggers a second `--skeleton` snapshot, so a click on a big web page costs two snapshots.

### Not the cause

Pixel coordinates going stale. Winku already acts on accessibility refs: `click`, `set_value`, `select` and the others are headless UI Automation calls that don't depend on where the window is. agent-desktop resolves each ref live and refuses it if the element changed (`STALE_REF`) or has a twin (`AMBIGUOUS_TARGET`). Only `type`, `double_click`, `right_click`, `focus` and `desktop_press` use real input. They bring the window to the front first.

## Other findings from the audit

3. **The default target can drift.** With no `window` given, every desktop call asks the shell again for `screen_target`: the window before the bar while the bar shows, else the *foreground* window (`capture.rs target_window`). If the bar folds to the pill during a task (it folds on focus loss while it holds a visual), "the window" silently becomes whatever the user is working in. The model may then observe or type into the wrong app. Observing a Chromium/Electron window that way also switches on its accessibility tree, which costs CPU, against the codebase rule.
4. **Focus is never given back.** `type` and `desktop_press` bring the window to the front and leave it there. Nothing records or restores the window the user was using.
5. **No step budget, time budget or loop detection.** The pi session retries provider errors (`maxRetries: 2`). Nothing counts tool steps, notices the same call failing again, or the same outline coming back unchanged.
6. **No skills.** `isolatedResourceLoader.getSkills` returns none. All guidance is five lines of system prompt plus the tool descriptions. agent-desktop ships a tested core guide compiled into the binary (`agent-desktop skills get desktop`), and Winku doesn't use it.
7. **No "ask before risky actions".** "Ask before running" is all or nothing per tool. There is no notion of a risky action (send, delete, buy, submit) inside an allowed app.

## What the open-source agents do

| | Observe | Find targets | Verify each action | Loops and no progress | Budgets | Window moved, closed or unfocused | Skills and playbooks |
|---|---|---|---|---|---|---|---|
| **microsoft/UFO** (UFO²) | UIA control tree plus an annotated screenshot of **one app window**, chosen by the HostAgent by handle | Control labels from the UIA list (vision detection as a fallback); API-first "Puppeteer" actions where an app has them | A fresh capture each step; the AppAgent compares it with the plan | Rounds (`MAX_ROUND`) | `MAX_STEP` 50 to 100, `MAX_ROUND`, `SLEEP_TIME` | Works on a window handle, not the screen; `MAXIMIZE_WINDOW` option; hands back to the HostAgent when the app window changes | Learns from demonstrations, help documents and past runs (`experience_learning`), retrieved per task |
| **browser-use** 1.0 | Browser state over CDP (DOM plus accessibility), screenshots; only the last 2 screenshots kept | Indexed elements; Python helpers in a REPL | A **judge** grades the run after it ends and writes "gotchas" (site lessons) | 0.x had `loop_detection_window`, `loop_detection_enabled`, `max_failures`=3; 1.0 lets the model retry within `max_steps` | `max_steps` (default 100) **and** `timeout` (1,700 s); at 90 % of either, one **delivery-only turn**: "Deliver the verified result now… Do not perform more browser actions" | n/a (it owns the browser) | Judge gotchas feed the next run |
| **Skyvern** | DOM scrape plus a screenshot each step | Element ids from the scraped DOM | `check-user-goal` prompt: has the navigation goal been met (with termination criteria)? | Step limits per task | `max_steps_per_run` | n/a | Workflows, saved and replayed |
| **browserbase/stagehand** | Accessibility tree of the page | `observe()` returns candidate actions with selectors | `act()` either succeeds or throws; **agent fallback** when a one-step act turns into a multi-step flow | Cached actions replay without the model (deterministic) | `maxSteps` on `agent.execute` | **Self-healing cache**: when a cached selector fails, the model is asked again | Auto-cache keyed by instruction, URL and options: "10 to 100× faster" reruns |
| **simular-ai/Agent-S** (S3) | Screenshot (plus a text table for grounding) | A separate grounding model maps a described element to coordinates | The worker must first judge "was the previous action successful?" from the new screenshot | A **reflection agent** looks at the trajectory each step, specifically "for cycles of actions continually repeated with no progress", and tells the worker to change course without dictating the action | Step budget, ending `DONE`, `FAIL` or `BUDGET_EXHAUSTED` | Re-grounds every step from a fresh screenshot | Procedural memory, plus narrative and episodic memory of past tasks |
| **bytedance/UI-TARS-desktop** | Screenshot after every action (`loopIntervalInMs` 500) | Pixel coordinates from the vision model | The next screenshot | `maxLoopCount` caps iterations | `maxLoopCount` | Pure vision, so it re-sees every step | None built in; a `call_user` action hands back to the human |
| **Open Interpreter** (OS mode, v0.4) | Screenshots, `computer.display.view()` | **Text and icons, not pixels**: `mouse.click("Submit")` via OCR; its own errors say coordinates are "highly likely to fail" | The model looks again | `loop_message` keeps it going until it says one of the `loop_breakers` ("The task is done", "Please provide more information", "The task is impossible") | none | Re-locates text on a fresh screenshot | none |
| **anthropic-quickstarts** computer-use demo | Screenshot (scaled to XGA); `only_n_most_recent_images` drops older ones | Pixel coordinates | The system prompt says to take a screenshot after each step and check that it worked before moving on | none | `max_tokens` per turn | Re-screenshots | none |

What carries over to Winku:

- **Act on elements, not pixels** (UFO, stagehand, Open Interpreter). Winku already does this, which is why a moved window by itself is harmless. Keep it, and keep physical input rare.
- **Work on one window by handle and keep it** (UFO). Winku should pin the target for the whole reply instead of asking "which window?" again on every call.
- **Fresh observation each step, but cheap** (all of them). Drop the second snapshot after actions. Keep only the newest outline in full (browser-use and the quickstart keep only the last 2 or 3 images).
- **Verify, then decide** (Agent-S, Skyvern, the quickstart prompt). This belongs in the skill files.
- **Notice cycles and no progress** (Agent-S reflection, browser-use 0.x loop detection). Do it cheaply in code: hash calls and outlines. Use a nudge first, then stop and ask.
- **Budgets with a graceful end** (browser-use): a step budget and a time budget, with one "deliver what you have" turn instead of a hard cut.
- **Hand back to the human** (UI-TARS `call_user`, Open Interpreter "Please provide more information"): an explicit way to stop and ask.
- **Playbooks** (UFO experience, Agent-S procedural memory, stagehand cache): skill files now. Later, lessons from runs, the way browser-use's judge writes gotchas.

## Ranked fixes

Each fix is one PR. Changes to behaviour go into `docs/SPEC.md` first.

| # | Fix | Fixes | Borrows from | Size |
|---|---|---|---|---|
| 1 | **Scoped interference.** The shell says which window the input went to: the foreground window for keys, the window under the cursor for clicks and the wheel. Plain mouse movement no longer locks anything; it only makes the eyes look worried. The engine refuses an action only in a window the user touched since its last look. Headless ref actions (click, set_value, select…) are never refused, because agent-desktop re-checks the ref live; their result still carries the note and a fresh outline. Physical input (`type`, `desktop_press`, double or right click, focus, window actions) in a touched window still needs a fresh look first. | Root cause 1 (the livelock) | UFO's window-handle scoping; agent-desktop's live ref identity check | M (Rust guard plus engine) |
| 2 | **Pin the target per reply.** Resolve "the window the user was in" once per reply, reuse it, and say so in the results. A window found with `desktop_windows` keeps the `chromium` flag (the shell adds it to the list, or the engine asks for it), so it gets the Chromium budget. | Findings 3 and 2b | UFO (HostAgent picks the window once) | S |
| 3 | **Window health check.** Before observing a Chromium window, ask the shell (Win32 only, free) whether it is minimized, covered or off-screen. If it is, say so in the result ("the window is covered; Chromium pauses covered windows") and offer `desktop_window focus` instead of letting the model wait. No second skeleton snapshot after actions: say "cut, observe with root=…" instead. | Root cause 2, finding 2c | agent-desktop's Windows guide; browser-use and the quickstart keep observations cheap | M |
| 4 | **Loop and no-progress guard plus budgets.** Count tool steps per reply. Fingerprint each call (tool plus arguments) and each outline. The same failing call twice, or three looks at an unchanged outline, gets a nudge in the result ("you are repeating; change approach or ask"). Over the limit, the reply stops and asks the user. A step budget with one "deliver what you have" turn. | Finding 5 (t3) | Agent-S reflection on cycles; browser-use loop detection, `max_failures` and the delivery-only turn; UI-TARS `maxLoopCount` | M |
| 5 | **Skill files**: browser, forms, desktop apps, files. Each covers observe, act, verify, and when to stop and ask. Loaded through pi's skills (so they're read on demand, not stuffed into the prompt), built from agent-desktop's bundled core guide. | Finding 6 (t2) | agent-desktop `skills get desktop`; Agent-S's "judge the previous action first"; Open Interpreter's loop breakers | M |
| 6 | **Settings › Agent**: max steps per task, loop-guard sensitivity, ask before risky actions (send, delete, buy, submit), restore focus afterwards. New switches are off by default where they change behaviour. | Findings 4 and 7 (t4) | UFO `MAX_STEP` and `SAFE_GUARD`; Open Interpreter `safe_mode` | M |
| 7 | **Scenario checks**: scripted runs against the fake agent-desktop. They cover a moved window with the user still working, a covered Chromium window, a stuck page that never changes, and a stale ref. Each run must finish or stop cleanly within the budget. Run on the Gitea Windows runner with `desktop-e2e.ts` for the real CLI. | t5 | browser-use's CI loop tests; UFO's evaluation | M |
| 8 | Later: lessons from runs. After a desktop task, write short site or app gotchas to LESSONS memory. | | browser-use judge gotchas; UFO experience learning | M |

Fix 1 alone removes the reported slowdown. Fixes 2 and 3 remove the remaining slow recovery after a window is moved or covered.
