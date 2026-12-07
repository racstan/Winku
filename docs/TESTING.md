# Trying Winku by hand

The automated checks are in [ARCHITECTURE.md](ARCHITECTURE.md#testing-and-ci). This page is for looking at the app: in a browser on mock data, and in the real app on a scripted model.

On-screen tests (any window you open) go on the smaller monitor, `\\.\DISPLAY2`, never the main screen. Headless Playwright is fine and preferred.

## In a browser: the mock

```powershell
cd app
bun run ui:dev
```

Open `http://127.0.0.1:5173/`. Outside Tauri the UI runs on `ui/src/lib/mock.ts` (canned replies, transcript and history); its header lists every URL parameter (`?connect=1`, `?theme=snow`, `?ctx=0.62`, …). Normal mock replies send a little reasoning first.

`?demo=` opens the bar and sends a prompt by itself, then plays a scripted reply with real timing. Add `&noauto` to wait for your own first send.

| URL | What plays |
| --- | --- |
| `?demo=thinking` | about 7 s of reasoning, then a short answer |
| `?demo=tools` | reasoning, then three tool steps (one fails) with reasoning between them, then the answer |
| `?demo=reply` | a short think, then a long streamed markdown answer |
| `?demo=long` | about 30 s of reasoning (for the eyes), then the answer |

The reasoning shows faintly under "Thinking" (three lines, newest in view), folds to one line once the answer or a tool step starts, and opens in full when that line is clicked.

### Screenshots and videos of the demos

With `bun run ui:dev` running (it must be this checkout's server: if port 5173 is taken, start another with `bunx vite --port 5199` and pass that port):

```powershell
cd app
$env:BASE_URL = "http://127.0.0.1:5173"; bun run demo-shots            # all four
$env:BASE_URL = "http://127.0.0.1:5173"; bun run demo-shots thinking tools   # some
```

Output in `app/.screenshots/demo/`: `<demo>-1-thinking-open.png`, `-4-folded.png`, `-5-expanded.png`, `-6-done.png` (the tools demo adds `-2-tool-running` and `-3-tool-failed`, long adds `-2-thinking-late`) and `<demo>.webm`, a recording of the whole run. The `long` demo takes about a minute.

For the motion itself (the eyes' life while listening, drawing and changing mood, and the bar opening and closing), `node scripts/life-video.mjs` with the same `BASE_URL` records the gallery's sequence player and the mock app to `app/.screenshots/life/`. `bun run motion-check` checks the motion budget (nothing runs at idle, reduced motion is still).

## The real app on a scripted model

`WINKU_FAUX_SCRIPT` runs the real app (window, hotkeys, typing) on the scripted `winku-faux` model instead of a provider. It sends no prompt and does not exit: you type, and the model answers from the script.

```powershell
cd app
$env:WINKU_FAUX_SCRIPT = "$PWD\scripts\faux\thinking.json"
bun run dev
```

`bun run dev` is a dev build, so WebView2 devtools are available (right-click, Inspect). Scripts: `scripts/faux/thinking.json`, `tools.json` (the engine's `ls`, then a `read` of a file that does not exist), `reply.json`. Each prompt takes the next step; when the script runs out the model echoes what you said.

It uses its own data dir, `%APPDATA%\winku-dev` (on macOS and Linux `winku-dev` under the OS data dir), so your settings, memory and threads are untouched. The first start fills in the dev settings to use the scripted model. `WINKU_DATA_DIR=<dir>` picks another folder in any mode.

### The script format

A file is an array of steps, or an object with options and the steps as `replies`:

```json
{
  "tokensPerSecond": 30,
  "replies": [
    { "thinking": "Reasoning shown faintly while it thinks.", "text": "The answer. <mood:happy>" },
    { "text": "Let me look.", "toolCalls": [{ "name": "ls", "arguments": { "path": "." } }] }
  ]
}
```

- Step fields are `FauxStep` in `engine/src/faux.ts`: `text`, `thinking`, `toolCalls`, `error`, and the `echo…` switches.
- Options are `FauxOptions` there. The shell fills in `reasoning: true` and `tokensPerSecond: 30` (slow, so thinking visibly streams) unless the file sets them.
- Only use safe, read-only tool names (`ls`, `read`). With "Ask before running" on, the permission ask shows as usual.

## The engine event log

`WINKU_DEBUG=1` makes the shell append every engine record it receives (`"dir": "in"`) and every command it sends (`"dir": "out"`) to `engine-events.jsonl` in the data dir, one JSON line each:

```json
{"at":"2026-12-07T15:04:05.123+01:00","dir":"in","msg":{"type":"thinking_delta","id":"p1","delta":"…"}}
```

At about 5 MB the file moves to `engine-events.jsonl.1` (replacing an older one). Off by default, costing one flag check per message. The path is printed to stderr at start. The log holds what you typed and what the model said: don't share it blindly.
