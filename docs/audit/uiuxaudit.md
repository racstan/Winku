# UI and UX audit (user-facing surfaces)

Audited at commit `21f7ddc`, 2026-12-07. Read-only review of `app/ui/src/main/`, `app/ui/src/lib/` (eyes, Markdown, Select, Combobox, theme.css), `app/ui/src/history/`, `app/ui/src/gallery/` and `eyes.html`, against docs/SPEC.md, USING.md and EYES.md. I did not run the app and took no screenshots; everything below is from reading code.

## Summary

- The surfaces are carefully built: model text goes through DOMPurify with the CSP behind it, links are checked, History has loading, empty, error and double-confirm delete states, form controls use proper combobox, listbox and switch roles, focus rings are global, and reduced motion is honoured in CSS and in the eyes.
- The weak spot is the keyboard and screen-reader path for the main safety feature: a permission prompt can be answered only with the pointer (or by tabbing to it), focus is not moved to it, and streamed replies are not announced.
- The Connect form can freeze on "Testing..." if saving the key throws.
- No High findings. 3 Medium, 7 Low.
- `eyes.html` and `src/gallery/` are a development gallery: they are not in the Vite build inputs (`app/vite.config.ts:14-18`), so they do not ship.

## Feature table

| Surface or state | Where | Status | Note |
|---|---|---|---|
| Resting pill and eyes | `lib/eyes/`, `main/Head.svelte` | Works as specified | The eyes button has an aria-label ("Open Winku" or "Close Winku"). Visual states not run. |
| Bar and message box | `main/Head.svelte` | Partial | Enter sends; Enter is swallowed with no feedback while Connect is needed (finding 10). |
| Reply bubble, streaming markdown | `main/ReplyBubble.svelte`, `ReplyView.svelte`, `lib/Markdown.svelte` | Partial | Focusable scroll region; no live region (finding 2); images dropped (finding 7). |
| Transcript (`Ctrl+J`) | `main/TranscriptList.svelte` | Works as specified | Focusable region with a label. |
| Permission prompt | `main/ReplyView.svelte:76-92` | Partial | Pointer or Tab only (finding 1); button copy (finding 5). |
| Error states | `ReplyView.svelte:58-65` | Partial | Message shown with `role="alert"`; only auth and config offer "Open Settings" (finding 6). |
| Empty and loading states | `ReplyView.svelte`, `Working.svelte`, History list | Works as specified | "Thinking" with elapsed time, "Drawing", History "Loading..." / "No history yet." / "No matches.". |
| Offline or no key | `main/Connect.svelte`, `state.svelte.ts` (`needsConnect`) | Partial | Connect form shows; save errors are lost (finding 3). |
| Onboarding / Connect | `main/Connect.svelte`, `lib/connect.ts` | Partial | No wizard, as specified; model list refreshes while typing (finding 9). |
| Visuals | `main/Visual.svelte`, `visuals.ts` | Works as specified | Sandboxed frame; Esc and Ctrl+J forwarded from the frame. |
| Attachments and drop | `main/Attachments.svelte`, `lib/dropimage.ts` | Not checked | Pointer behaviour not exercised. |
| Undo toast after Clear | `main/App.svelte:261-266`, `state.svelte.ts:110,532` | Partial | Five seconds, button only (finding 4). |
| Hotkey hints | `main/HotkeyHints.svelte` | Works as specified | `role="status"` with a label. |
| History window | `history/App.svelte` | Works as specified | Search, restore, delete with a second click, error line with `role="alert"`. |
| Settings window chrome | `settings/App.svelte`, `lib/Select.svelte`, `Combobox.svelte`, `Switch.svelte` | Works as specified | Combobox, listbox, option and switch roles; arrows, Home/End, Escape. |
| Theme and contrast | `lib/theme.css`, `lib/appearance*.ts` | Works as specified | Muted `#aaaeb9` and faint `#979daa` on `#0c0e13` are well above 4.5:1; SPEC claims 4.5:1 on every theme and I checked only Midnight. |
| Reduced motion | `theme.css:262-269`, `lib/motion.ts`, eyes `reduceMotion` | Works as specified | CSS kills transitions and animations; `.shimmer` keeps readable muted text. |
| Gallery (`eyes.html`) | `src/gallery/` | Works as specified | Development tool, not bundled. |

## Findings

### 1. Medium: a permission prompt cannot be answered from the keyboard
- Evidence: `app/ui/src/main/ReplyView.svelte:76-92` (a `role="alertdialog"` with three buttons); `app/ui/src/main/visuals.ts:112-116` (`winkuKey` knows only `Escape` and `Ctrl+J`); `main/App.svelte:169-172` (the window's `keydown` only calls `app.key`). Nothing calls `.focus()` on the prompt.
- What is wrong: when "Ask before running" is on, the model stops and waits. Esc denies (it aborts), but Allow once and Always allow need a click, or Tab from the message box through the eyes button, tool rows and links.
- Consequence: a keyboard-only user, or anyone driving Winku by voice and hotkeys, has to reach for the mouse at the moment Winku is waiting on them. A screen-reader user is not told a prompt appeared, because the bar does not take focus.
- Suggested fix: move focus to "Allow once" when a prompt opens and add `Enter` for allow once (Esc already denies).

### 2. Medium: streamed replies are not announced to screen readers
- Evidence: no `aria-live` or `role="log"` anywhere under `app/ui/src/main` or `app/ui/src/lib` (only `role="status"` on "Thinking", "Drawing", the toast, the hints and the Connect status). The reply is plain `Markdown` inside a focusable `role="region"` (`ReplyBubble.svelte:134`).
- What is wrong: text streams into the DOM without a live region.
- Consequence: a screen-reader user hears "Thinking" and then nothing until they move to the region by hand. For a tool whose point is a quick answer, the answer is silent.
- Suggested fix: put the finished reply (not each delta) in a polite live region, or announce "Reply ready" and keep focus where it is.

### 3. Medium: the Connect form freezes if saving the key or settings fails
- Evidence: `app/ui/src/main/Connect.svelte:96-113` (`connect` sets `busy = true`, then `await shell.secretSet(...)` and `await shell.settingsSet(...)` with no `try`/`finally`); the status shows "Testing..." while `busy` (`:159-160`) and both buttons are `disabled={... || busy}` (`:174-175`).
- What is wrong: when the credential store is unavailable (documented for Linux without a keyring in USING.md) the call rejects and `busy` stays true.
- Consequence: first-run users on that setup see "Testing..." forever, with no error and no way to retry in that bar.
- Suggested fix: `try`/`catch`/`finally`, and show the error in the status line. The same pattern is in Settings (settingsaudit finding 1).

### 4. Low: Undo after Clear lasts five seconds and only works with a click
- Evidence: `state.svelte.ts:110` (`UNDO_MS = 5000`) and `:530-536` (the toast is cleared by a timer); the undo is a button inside the toast (`App.svelte:262-266`). SPEC section 5 specifies a "5 s Undo toast".
- What is wrong: no shortcut, and the toast is not focusable until Tab reaches it.
- Consequence: after `Ctrl+Alt+X` a keyboard user cannot reliably undo; the fallback is History > Restore.
- Suggested fix: bind `Ctrl+Z` (while the toast is up) to Undo, or keep the toast while it holds focus.

### 5. Low: "Always allow this command" is wrong for most tools
- Evidence: `ReplyView.svelte:83`.
- What is wrong: the same label is used for `write`, `edit`, `open`, `clipboard_write` and the desktop tools; the grant is a path, a target, a clipboard action or an app (ARCHITECTURE.md "Agent tools").
- Consequence: the user cannot tell what "always" will cover (for `write` it is that exact path, for a desktop action it is the whole app).
- Suggested fix: use the allow key's meaning in the label ("Always allow writes to this file", "Always allow Notepad").

### 6. Low: network and model errors offer no next step
- Evidence: `ReplyView.svelte:13` (`fixable` only for `auth` and `config`) and `:58-65`.
- What is wrong: an offline or rate-limited reply shows the message and nothing else. After "The engine stopped; restarting it." (`engine.rs` `on_exit`) there is no follow-up when it is back.
- Consequence: the user retypes or guesses.
- Suggested fix: a "Try again" link that resends the last message; clear the engine-restart error when `ready` arrives. (Whether the restart notice clears itself was not checked.)

### 7. Low: Markdown images vanish without a trace
- Evidence: `app/ui/src/lib/markdown.ts:12` (`FORBID_TAGS` includes `img`); `theme.css` still styles `.md img`.
- What is wrong: `![chart](https://...)` renders nothing, not even the alt text.
- Consequence: a reply that points to a picture looks empty in that spot. Blocking remote images in the main window is the right call (privacy and CSP).
- Suggested fix: replace the image with a link or its alt text.

### 8. Low: the code-block Copy button ignores failure
- Evidence: `lib/Markdown.svelte:34-45` (`await navigator.clipboard.writeText(...)` inside a click handler with no `catch`).
- What is wrong: if the clipboard is denied the promise rejects, "Copied" is never shown and nothing else happens.
- Consequence: silent no-op; the label also does not say which block it copies when several are on screen.
- Suggested fix: catch and show "Couldn't copy"; give each button an `aria-label` with the language.

### 9. Low: Connect sends half-typed keys and addresses
- Evidence: `Connect.svelte:66-83` (an effect re-runs `listModels(provider, key)` 300 ms after any change to the provider, base URL or key), which for a custom endpoint sends `Authorization: Bearer <key so far>` to `<base URL so far>/models` (`engine/src/runtime.ts:200-215`).
- What is wrong: while the user types a key or an address slowly, partial values go to whatever host the field currently names.
- Consequence: a partial key leaves the machine, and pasting a URL character by character can probe intermediate hosts. Low because it is the user's own provider.
- Suggested fix: list models on blur or on an explicit "Load models" action once the URL parses.

### 10. Low: Enter does nothing, silently, while a model must be connected
- Evidence: `main/Head.svelte:203-208` (`if (app.needsConnect) return;`).
- What is wrong: if the user types into the bar and presses Enter before connecting, the text stays and no message explains why.
- Consequence: it looks broken on first run.
- Suggested fix: focus the Connect form or show "Connect a model first".

## Docs drift

- SPEC section 4 table says Determined shows "once in a long agent run (12 tool steps or 3 minutes)" (line 84); the same file (line 98), EYES.md and the code use 20 steps or 2 minutes (`lib/eyes/controller.svelte.ts:106-107`).
- USING.md "Keys" omits `Ctrl+Alt+B` (Bring Winku here), which SPEC section 5 and `settings.ts` have; its right-click list omits "Scheduled (n)" and the update-restart item (`menu.rs:49-53`).

## Not checked

- Anything that needs the app running: real contrast on every theme, animation timing, the dot field, drag, snap, auto-collapse, fullscreen hiding, and how the bar looks at each size.
- The full Settings window flow (see settingsaudit), `Attachments.svelte`, `Dots.svelte`, `AppearancePicker.svelte` and the eyes controller beyond the constants above.
- Screen-reader behaviour in practice (NVDA, VoiceOver, Orca); the findings are from the markup.
- Copy and wording on pages I did not read in full. The Connect, permission, error, History and Settings strings I read are plain and consistent.
- No UI tests were run (`bun test ui/test` needs `node_modules`).
