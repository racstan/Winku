# Settings audit (end to end)

Audited at commit `21f7ddc`, 2026-12-07. Read-only review of `app/ui/src/settings/`, `app/ui/src/lib/settings.ts`, `defaults.ts`, `appearance*.ts`, `HotkeyField.svelte`, `app/src-tauri/src/settings.rs`, `secrets.rs` and the `settings.json` schema in ARCHITECTURE.md. No tests were run.

## Summary

- The schema is consistent across the three places that define it (Rust `Settings`, TypeScript `Settings`, the ARCHITECTURE.md sketch), with two small gaps. Every setting I traced in the UI is written through `settings_set` and read by the code that uses it. Defaults match between `settings.rs` and `defaults.ts`.
- Validation is the weak side: the Rust `normalize` cleans appearance, eyes, voice and search, but not `updates`, hotkeys, action outputs, numeric limits or thinking levels, and a single wrongly typed field makes the whole file get set aside.
- The UI hides failures: `save()` ignores a failed write, and the Model page leaves its buttons disabled forever if saving the key throws.
- The keys page cannot unbind a key, although the shell supports it.
- 2 Medium, 6 Low findings.

## Feature table

| Setting or area | Where | Status | Note |
|---|---|---|---|
| Provider, main and quick model, thinking | `settings/App.svelte:398-414`, `settings.rs:54-66`, `configure_command` | Partial | Persisted and sent to the engine; a failed key save leaves the page stuck (finding 1). |
| Context size, compaction reserve | `App.svelte:1100-1135`, `settings.rs:28-29` | Partial | UI minimum for context only; no Rust validation (finding 4). |
| "Its voice" (assistant style) | `App.svelte:1137-1146` | Works as specified | Debounced save, sent as `assistantStyle`. |
| Ask before running, always allow | `App.svelte` (Tools page), `commands.rs` | Works as specified | Changes apply live to a running reply (engine `sameExceptLive`). |
| Web search provider, URL, keys, test | `App.svelte:464-530`, `settings.rs:352-405`, `secrets.rs` | Works as specified | Provider and URL normalized; keys per provider in the credential store; saved immediately. |
| Memory recall and tidy switches | `App.svelte:707`, `settings.rs:325-345` | Works as specified | Turning recall off unloads the model (`commands.rs:35`). |
| Speech: models, voice, devices, reply mode, say length | `App.svelte:530-700`, `settings.rs:296-540` | Works as specified | `Voice::normalize` repairs every enum and range. `inputDevice` and `outputDevice` are missing from ARCHITECTURE.md. |
| Voice profiles (default and by app) | `App.svelte:1606-1635`, `settings.rs:68-75, 654-665` | Works as specified | Case-insensitive app match. |
| Actions (name, prompt, output, toggles) | `App.svelte:1636-1668`, `settings.rs:77-90, 540-590` | Partial | Five slots enforced by `normalize`; output string not validated; "use my voice" ignored for agent actions (finding 6). |
| Keys: bindings, leader, conflicts, AltGr | `App.svelte:433-450, 805-840, 1672-1710`, `HotkeyField.svelte`, `hotkey.ts`, `hotkeys.rs` | Partial | Duplicate, taken-by-another-app and AltGr warnings work; no way to unbind (finding 3). |
| Appearance: size, hide, auto-collapse, theme, colour | `App.svelte:1712-1770`, `settings.rs:146-290` | Works as specified | Unknown theme, colour, collapse seconds read as defaults; `eyes.size` falls back to small in `EyeSize::parse` (`window.rs:49`). |
| Appearance parts (hair, mustache, beard, lashes, brows) | `appearance.ts`, `AppearancePicker.svelte`, `settings.rs:172-245` | Works as specified | `Appearance::normalize` validates every style and colour. |
| Schedules page | `App.svelte:870-900` | Works as specified | Lists tasks with Cancel; has no reset, as in SPEC. |
| Updates, launch at login | `App.svelte` (App page), `settings.rs:408-435`, `update.rs` | Partial | Unknown `updates` string is not repaired and reads as auto (finding 5). |
| Reset this page, reset all | `settings.rs:758-830`, `commands.rs`, `App.svelte:1820-1850` | Partial | Matches SPEC except the voice-profile choice on the Memory page (finding 7). |
| Load, save, unknown fields | `settings.rs:668-725` | Partial | Atomic write; unknown fields kept via `flatten`; strict about types (finding 8). |
| Secrets | `secrets.rs` | Works as specified | Account names validated; keys never reach the UI. |
| Docs schema | ARCHITECTURE.md `settings.json` | Differs from docs | Two fields missing (see Docs drift). |

## Findings

### 1. Medium: the Model page stays "Working..." forever when saving the key fails
- Evidence: `app/ui/src/settings/App.svelte:398-414` (`saveModel`: `modelBusy = true`, then `await shell.secretSet(...)` and `await shell.settingsSet(...)` with no `try`/`finally`); the buttons are `disabled={modelBusy || ...}` at `:1061-1062`.
- What is wrong: `secret_set` returns an error when the credential store is unavailable (`secrets.rs:81-85`, with the Linux keyring hint). The rejection is unhandled, so `modelBusy` is never reset and nothing is shown.
- Consequence: on a Linux box with no keyring (documented in USING.md) the user clicks Save and the page freezes with "Working..." and disabled buttons. The only way out is to close and reopen Settings. The same pattern is in the Connect form (see uiuxaudit finding 3).
- Suggested fix: wrap in `try`/`finally`, show the error text in the status line.

### 2. Medium: a failed settings write is silent
- Evidence: `App.svelte:426-432` (`save`: `saveTimer = setTimeout(() => void shell.settingsSet(next), debounce)`); `:481-490` (`saveSearch` ends with `.catch(() => {})`). In Rust, `Store::replace` returns an error when the file cannot be written (`settings.rs:861-867`).
- What is wrong: the UI has already shown the new value, and the error from a full disk, a read-only folder or antivirus is dropped.
- Consequence: the user believes a setting is saved; after a restart it is back to the old value.
- Suggested fix: catch the rejection, put the control back to the saved value and show "Couldn't save settings: <reason>".

### 3. Low: a key binding cannot be cleared from the UI
- Evidence: `app/ui/src/lib/HotkeyField.svelte:10-21` (Backspace and Delete are captured and `bindingFromEvent` returns null without a modifier, `hotkey.ts:12-22`); only the leader key has a Clear button (`App.svelte:1704`). The shell treats an empty string as unbound (`hotkeys.rs:65-66`) and ARCHITECTURE.md "Hotkeys" says so.
- What is wrong: to free `Ctrl+Alt+B` the user can only pick another combination.
- Consequence: someone who does not want the "Bring" key, or whose action key clashes with another app, cannot turn it off. If two rows were both empty, `duplicates()` (`hotkey.ts:26-33`) would also flag them as "Used twice".
- Suggested fix: a "Clear" button per row; skip empty strings in `duplicates`.

### 4. Low: numeric limits are checked only in the browser, if at all
- Evidence: `App.svelte:1113-1116` (context size below 16384 is silently not saved, no message), `:1131-1132` (`Number(value) || null`, so 0, empty or a negative number turns into the default; `min="2048"` is only a hint); `settings.rs:595-610` (`normalize` does not touch `context_limit` or `compaction_reserve_tokens`).
- What is wrong: typing 5000 in "Context size" does nothing and says nothing; a hand-edited file or a future caller can store 0, a negative or a huge reserve. Whether a reserve at or above the context window makes compaction fire on every turn is Unverified (it is pi's behaviour).
- Consequence: confusing behaviour and unchecked values reaching the engine.
- Suggested fix: validate and clamp in `normalize` (and show a hint under the field).

### 5. Low: `updates`, action outputs and thinking levels are not validated, and unknown `updates` means auto-install
- Evidence: `settings.rs:595-610` (`normalize` has no `updates`, `hotkeys`, `actions[].output` or `main.thinking` handling); `update.rs:52-58` (`Policy::parse`: anything but `"notify"` or `"off"` is `Auto`); `settings.rs:~400-406` sets the macOS default to `"notify"` because auto-install breaks permissions (ADR 0005).
- What is wrong: a typo or a hand-edited value on macOS gets auto-install, the one mode the ADR avoids. What the App page's Select shows for an unknown value was not checked.
- Consequence: minor, but it contradicts the documented platform default. A bad `output` or `thinking` string only fails later, in the engine.
- Suggested fix: normalize `updates` to the platform default, `output` to `replace`, and the thinking level to the model's nearest level.

### 6. Low: "Write in your voice" is shown for the "Use tools" action but has no effect
- Evidence: `App.svelte:1652-1656` (the voice switch is shown for every output, while the context switch is hidden for `agent`); `engine/src/main.ts:44-48` (an agent action goes through `engine.prompt` and ignores `useVoice`); `engine/src/action.ts:109` is the only reader.
- What is wrong: toggling it on "Do it" changes nothing (the main thread already picks a voice profile by app from its frozen prompt).
- Consequence: a dead control.
- Suggested fix: hide it for `agent`, like the context switch.

### 7. Low: "Reset this page" on Memory leaves the voice-profile choice alone
- Evidence: `settings.rs:789` (`"memory" => fresh!(memory.extra)` resets only `memory.recall` and `memory.tidy`); the "Your voice" group (default profile and per-app profiles) is on the same page (`App.svelte:1378, 1606-1635`) and is `voiceProfiles`, which only `all` resets (`settings.rs:~810`).
- What is wrong: SPEC section 3 says Memory and voice resets "its switches and settings", never the notes or profile text. The default profile and app mappings are settings on this page.
- Consequence: after Reset this page the user still has their per-app voice mapping.
- Suggested fix: reset `voice_profiles` in the `memory` scope (keeping the profile files), or word the confirmation to say what is kept.

### 8. Low: one wrongly typed field makes Winku set the whole settings file aside
- Evidence: `settings.rs:673-696` (`load`: if `serde_json::from_str::<Settings>` fails the file is renamed to `settings.json.bad` and defaults are used); only `collapseSeconds` has a lenient reader (`settings.rs:250-256`).
- What is wrong: `"contextLimit": "250000"` or `"launchAtLogin": "yes"` in a hand-edited file loses the provider choice, actions, hotkeys and everything else.
- Consequence: the data is kept in `.bad`, so nothing is destroyed, but the app comes up unconnected with no explanation in the UI.
- Suggested fix: parse leniently per field (as for `collapseSeconds`) or tell the user in the UI that the file was set aside.

## Docs drift

- ARCHITECTURE.md `settings.json` shows `voice` without `inputDevice` and `outputDevice` (present in `settings.rs:299-305` and `settings.ts:59-62`).
- `settings.rs:328` comment says tidy "merges duplicates, drops stale ones"; SPEC section 9 says notes are never deleted by tidy.

## Not checked

- Every control in the 2,500-line `settings/App.svelte` individually; I traced model, conversation, tools, search, keys, actions, appearance, reset and the voice-profile group.
- Voice device pickers and the voice-model download UI (`App.svelte:530-700`).
- The `MemoryMap` view and the memory message tester.
- Behaviour on a settings change while a reply is running beyond what `engine.ts` (`sameExceptLive`) shows.
- No UI tests were run (`bun test ui/test` needs `node_modules`, which the worktree does not have).
