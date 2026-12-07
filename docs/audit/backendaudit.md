# Rust shell audit (app/src-tauri)

Audited at commit `21f7ddc`, 2026-12-07. Read-only review against docs/SPEC.md, ARCHITECTURE.md, USING.md and PRIVACY.md. No cargo builds or tests were run, and the Linux and macOS code paths were read, not run.

## Summary

- The shell is in good shape. Engine supervision (restart with backoff), settings load/save (temp file plus rename), secrets handling, the model-download checksums, the `open_external` scheme check and the visual CSP all do what the docs say.
- No High findings. The one Medium is that the action hotkeys (`Ctrl+Alt+1`-`5` and `Ctrl+Alt+Q`) simulate `Ctrl+C` in terminals on Windows, which the docs say Winku never does; USING.md even sends terminal users to `Ctrl+Alt+Q` for this.
- Smaller issues: unbounded clipboard text, a credential-store error that looks like "no key", temp copies of visuals that are never deleted, and a dev server that listens on every interface.
- 1 Medium, 8 Low findings (two are Unverified).

## Feature table

| Feature | Where | Status | Note |
|---|---|---|---|
| Engine process, restart, JSON-lines bridge | `engine.rs` | Works as specified | Backoff 0.5 s to 30 s; configure re-sent on start; pending calls failed on exit. `engine_call` times out at 60 s (finding 7). |
| Global hotkeys, tap/hold, leader key | `hotkeys.rs` | Works as specified | `TAP_MAX` 250 ms; empty binding means unbound (the UI cannot produce one, see settingsaudit finding 3). |
| Hotkey hints (hold the prefix) | `hint.rs`, `hint/` | Not checked | Windows raw input, X11 XInput, macOS event tap read only for structure. |
| Selection capture, now line | `capture.rs` | Works as specified | Caps: selection 2000, window text 8000, title 300. Summon copy uses the terminal guard. |
| Screenshots | `capture.rs` (`MAX_EDGE` 1568) | Works as specified | Downscaled before sending. |
| Actions: capture, run, paste-back | `actions.rs` | Differs from docs | No terminal guard on the copy (finding 1); paste lands at the caret if the selection is gone (finding 5). |
| Clipboard read/write | `clipboard.rs` | Partial | No size cap on text (finding 2). Private content never returned. |
| Clipboard history | `clipboard_history.rs` | Partial | 20 entries, memory only, own-copy spans; entries are not size-capped (finding 2). |
| Scheduler and tasks | `scheduler.rs`, `tasks.rs` | Works as specified | Limits 50 tasks, 5 watches, 15 s minimum, 7-day expiry, jitter, late-timer drop all present. |
| Watch processes | `scheduler.rs:425-480, 565-585` | Partial | Tree kill on cancel and quit; see findings 8 and 9. |
| Secrets storage | `secrets.rs` | Works as specified | One account per keyed provider. Read errors are swallowed (finding 3). |
| Settings file | `settings.rs` | Works as specified | Atomic save; invalid file moved to `.bad`. Validation gaps are in settingsaudit. |
| Updater | `update.rs`, `tauri.conf.json` | Works as specified | Signature pubkey set; auto/notify/off. Unknown value reads as auto (settingsaudit finding 5). |
| Windows, fullscreen, gaze | `window.rs`, `fullscreen.rs`, `gaze.rs`, `eyes_fx.rs` | Not checked | Large files; read only the entry points. |
| Voice (STT, TTS, audio) | `voice/` | Works as specified | Pinned URLs and SHA-256 for every asset; install into a temp folder then rename. |
| Memory search model | `recall/` | Works as specified | Pinned Hugging Face commit and SHA-256. |
| Visual scheme and CSP | `visuals.rs` | Works as specified | Own origin, no `connect-src`; see aiaudit finding 3 for what it still allows. |
| Open in browser | `commands.rs:383-391` | Partial | Copy under temp is never removed (finding 4). |
| `open_external`, `open_data_path` | `commands.rs` | Works as specified | http(s) only; data paths are a fixed list. |
| Windows platform code | `platform/windows.rs` | Works as specified | Selection via UIA then copy; paste with restore after 500 ms. |
| Linux platform (X11, Wayland via XWayland) | `platform/linux.rs` | Not checked | Terminal list and Ctrl+Shift+C/V handling read; not run. |
| macOS platform | `platform/macos.rs` | Not checked | Never run on a Mac (USING.md says the same). |
| tauri.conf and capabilities | `tauri.conf.json`, `capabilities/default.json` | Works as specified | CSP `default-src 'self'`; frame-src limited to the visual scheme; per-OS bundle targets in `tauri.linux.conf.json` and `tauri.macos.conf.json`. |

## Findings

### 1. Medium: action hotkeys press `Ctrl+C` in terminals
- Evidence: `app/src-tauri/src/actions.rs:143-151` (`capture_selection` calls `platform::uia_is_safe(...)` then falls back to `platform::selection_via_copy` with no guard). The summon path does check: `capture.rs:359` (`platform::summon_copy_is_safe(window)`). USING.md "Actions": "In terminals ... use `Ctrl+Alt+Q` instead, because Winku won't press `Ctrl+C` there for you."
- What is wrong: `Ctrl+Alt+Q` and the five action keys share `capture_selection`. In a Windows console or Windows Terminal with nothing selected (or when UI Automation does not answer), `selection_via_copy` sends a plain `Ctrl+C` (`platform/windows.rs:1050`, `send_ctrl(b'C')`).
- Consequence: pressing `Ctrl+Alt+Q` with nothing selected in a terminal stops the running program. On Linux terminals the copy uses `Ctrl+Shift+C` and on macOS `Cmd+C`, which are safe, so this is Windows-specific.
- Suggested fix: use `summon_copy_is_safe` in `capture_selection`, and when the copy is not allowed return "Select some text first" (or, in a terminal, read UI Automation only).

### 2. Low: clipboard text is read and kept without a size limit
- Evidence: `clipboard.rs:114` (`Raw::Text(text) => Content::Text { text }`); `clipboard_history.rs:91` (`self.entries.truncate(CAP)` limits the count only).
- What is wrong: a multi-megabyte copy goes whole into a `clipboard_read` tool result (and so into the model's context and the thread) and sits in memory 20 times over.
- Consequence: one large copy can burn the context window or the user's token budget; memory use grows with what the user copies.
- Suggested fix: cap `clipboard_read` text (for example 50,000 characters with a "truncated" note) and cap each history entry.

### 3. Low: an unreadable credential store looks like "no key"
- Evidence: `secrets.rs:73-79` (`get` returns `None` for any error, including a locked or missing keyring).
- What is wrong: `configure` (`engine.rs:203`) then sends no key, and the UI shows the Connect form or an auth error. Only `set` shows the keyring hint (`secrets.rs:62-66`).
- Consequence: on Linux without a running keyring a user who already connected is told to connect again, and sees the real reason only when saving fails.
- Suggested fix: keep the error and surface it once ("Winku couldn't read your key: is a keyring running?").

### 4. Low: "Open in browser" copies are never deleted
- Evidence: `commands.rs:383-391` writes to `temp_dir()/winku-visuals`; nothing under `app/src-tauri/src` removes that folder (only tests call `remove_dir_all`).
- What is wrong: the copy includes any local images the page inlined. SPEC section 3 says deleting a History entry deletes its visuals; this copy is outside that.
- Consequence: pictures from the user's disk stay in the temp folder after the visual and its thread are deleted. On Linux the shared `/tmp/winku-visuals` path is also guessable.
- Suggested fix: use a per-user, per-run folder and delete it at quit, or delete the file when the history entry goes.

### 5. Low: a replace action pastes at the caret if the selection is gone
- Evidence: `actions.rs:199-215` (`on_engine_record` focuses the original window and pastes; it never checks the selection is still there).
- What is wrong: if the user clicked elsewhere in that window while the model worked, the result is inserted at the new caret instead of replacing the text.
- Consequence: duplicated or misplaced text. `Ctrl+Z` undoes it, and SPEC section 6 deliberately has no preview, so this is a known trade-off rather than a bug.
- Suggested fix: optional; compare the window's current selection with the captured one and show the result in the bar if they differ.

### 6. Low: the dev server listens on every network interface
- Evidence: `app/vite.config.ts:11` (`host: "0.0.0.0"`).
- What is wrong: `bun run ui:dev` and `tauri dev` serve the UI to the whole LAN.
- Consequence: development only (the production build uses the bundled files), but on shared networks it exposes a dev build.
- Suggested fix: bind to `127.0.0.1`, or only widen it for the phone-preview case.

### 7. Low (Unverified): `engine_call` gives up at 60 s while some engine work can take longer
- Evidence: `engine.rs:33` (`CALL_TIMEOUT` 60 s); the engine's extension install allows 50 s (`engine/src/extensions.ts:24`) before loading, and `memory_tidy` calls the Quick model (`engine.ts:339`).
- What is wrong: if either exceeds 60 s the UI sees "the engine did not answer" while the work finishes in the background.
- Consequence: a confusing error on a slow network or a long tidy. Unverified: I did not time either.
- Suggested fix: a longer timeout for `extension_install` and `memory_tidy`.

### 8. Low: restored watches start their command without asking again
- Evidence: `scheduler.rs:449-480` (`start_watch` spawns `watch_command(&job)` with no permission check); SPEC section 7: "Scheduled runs obey 'Ask before running'".
- What is wrong: a watch approved while "Ask before running" was off runs again after every restart even if the user later turns the switch on.
- Consequence: a command the user would now be asked about starts silently at launch. The model-side runs it triggers still ask.
- Suggested fix: pause restored watches while "Ask before running" is on and show a notice, or ask once per restart.

### 9. Low (Unverified): a watch command may outlive Winku if Winku is killed
- Evidence: `scheduler.rs:410-420` and `:565-585` kill the process tree on quit and cancel (`taskkill /T /F`, or `kill -KILL -<pgid>`); no Windows job object appears to tie children to the shell.
- What is wrong: a crash or an end-task of Winku leaves the watch's PowerShell running.
- Consequence: an orphaned background command with no owner. Unverified: I did not test a forced kill.
- Suggested fix: create the child in a job object with kill-on-close (Windows) and a parent-death signal (Linux).

## Docs drift

- SPEC section 1 says Linux ships as "AppImage/deb"; `tauri.linux.conf.json` also builds `rpm`, and USING.md mentions `.rpm` updates.
- SPEC section 7 (Clipboard) ends "Outside Windows the tools report that the clipboard isn't available"; ARCHITECTURE.md and the code (`platform/linux.rs`, `platform/macos.rs`) implement it on Linux and macOS.
- SPEC section 3 lists the right-click menu without the update-restart item that `menu.rs:52-54` adds while an update waits.
- `settings.rs:328` says tidy "merges duplicates, drops stale ones"; SPEC section 9 says tidy never deletes notes.
- `tauri.conf.json` `bundle.targets` is `["nsis"]`, the other platforms override it; fine, but a Windows-only reading of that file misses the Linux and macOS targets.

## Not checked

- Real behaviour on Linux (X11 and XWayland) and on macOS (permissions, event tap, `say`, Keychain): read, not run.
- Window geometry, snapping, fullscreen detection and the gaze poller (`window.rs`, `fullscreen.rs`, `gaze.rs`).
- Voice capture and TTS quality, device fallback, and the hint overlay.
- No `cargo build`, `cargo test` or `cargo clippy` was run (instructed not to build).
- The updater's end-to-end install and the signing key's real validity.
