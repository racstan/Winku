# Contributing to Winku

Thanks for helping. Winku is a small project with one maintainer, so here is how to make your time count.

## Issues first

- **Bugs.** [Open a bug report](https://github.com/racstan/Winku/issues/new?template=bug.yml). The Winku version (shown at the bottom of Settings), your Windows version (or Linux distribution, desktop, and X11 or Wayland) and the steps to make it happen again matter most.
- **Ideas.** [Open a feature idea](https://github.com/racstan/Winku/issues/new?template=idea.yml). [docs/SPEC.md](docs/SPEC.md) decides what Winku does, so an idea that changes it gets discussed before anyone writes code.
- **Pull requests.** Open an issue first and wait until we agree on the change. A PR that arrives without one may be closed, however good the code is, because it can clash with plans you couldn't see.
- **Security problems** go through the private route in [SECURITY.md](SECURITY.md), never a public issue.

Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## Build from source

You need [Bun](https://bun.sh) 1.4, Rust (stable) and, on Windows, the WebView2 runtime and the MSVC build tools. On Linux you also need Tauri's system packages plus `libasound2-dev`:

```sh
sudo apt-get install -y libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev libssl-dev libdbus-1-dev libasound2-dev
```

On macOS you need Xcode's command line tools (`xcode-select --install`). A Mac build made this way is signed ad hoc like the release; since you built it yourself, macOS doesn't quarantine it. The macOS OS layer is `app/src-tauri/src/platform/macos.rs` ([ADR 0005](docs/adr/0005-macos-unsigned-build.md)). Nobody on the team has a Mac, so if you do, trying a build and reporting what works is a big help. Without one, CI's `macos` job is the check.

The Linux OS layer is `app/src-tauri/src/platform/linux.rs`, on X11 ([ADR 0003](docs/adr/0003-linux-runs-on-x11.md)). Try it in an X11 session, or in WSLg on Windows, which is an XWayland display. In WSLg an X window has focus only after you click it, and only then do the hotkeys reach Winku. Computer use doesn't work in WSLg: agent-desktop lists windows through `_NET_CLIENT_LIST`, which WSLg's window manager doesn't publish. Keep the checkout on the Linux file system (not under `/mnt`), or `bun install` and the build crawl.

```sh
cd app
bun install
bun run dev        # builds the engine, then runs the app with hot reload
bun run build      # release build with the installer
```

`bun run ui:dev` serves only the UI in a browser, with a mock shell. `bun run screenshots` captures it.

## Tests

```sh
cd engine && bun test                      # engine
cd app && bun run check && bun run test    # UI
cd app/src-tauri && cargo test             # shell
```

CI runs all three on Linux for every pull request (see below).

## How a change lands (CI on the local Gitea)

CI doesn't run on GitHub Actions; it runs on the maintainer's local Gitea, whose runner has only Linux machines. Its workflow is [.gitea/workflows/ci.yml](.gitea/workflows/ci.yml), the Linux job of `.github/workflows/ci.yml` (engine typecheck and `bun test`, UI `bun run check` and `bun run test`, the motion check, `cargo fmt`, `clippy` and `cargo test` with Tauri's system packages). Gitea reads `.gitea/workflows` and ignores `.github/workflows`; keep the two Linux jobs in step when you change either. The Windows and macOS jobs in `.github/workflows/ci.yml` aren't run anywhere automatically, so check Windows by hand on a PC when a change touches it.

Every change, however small, goes through its own GitHub pull request:

1. Branch from an up-to-date `main`: `git switch -c <topic>`.
2. Commit, then push the branch to both remotes: `git push -u origin <topic>` and `git push gitea <topic>`. Gitea runs CI on every pushed branch, for its head commit.
3. Open the pull request on GitHub: `gh pr create --repo racstan/Winku`.
4. Merge only when the Gitea run for the PR's **head commit** is green: `pwsh -File scripts/merge-when-green.ps1` waits for that run and merges (`-CheckOnly` only reports). It refuses a red run, a missing one, or one for an older commit. A new push restarts the wait, since the head commit changed.
5. Update `main` and push it to Gitea too, so the mirror stays current: `git switch main; git pull; git push gitea main`. Pushes to `main` don't start a run (the same code already passed on its PR branch); start one by hand from Gitea's Actions tab if you need it.

Setting it up on a new machine: `git remote add gitea http://127.0.0.1:3030/root/Winku.git`. The Gitea repo is private; the scripts read a token from the user environment variable `GITEA_TOKEN`, and a push needs it as a header if Git has no stored login (`git -c "http.extraHeader=Authorization: token <token>" push gitea <branch>`). Run results are on Gitea under the repo's Actions tab.

## Where things are

- [docs/SPEC.md](docs/SPEC.md) describes what Winku does, and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) how it's built.
- [GLOSSARY.md](GLOSSARY.md) has the words the docs and code use, such as eyes, bar, thread and task. Please use them in issues and PRs too.
- [docs/brand/BRAND.md](docs/brand/BRAND.md) covers the logo, colours and how Winku's text sounds.
- [docs/RELEASING.md](docs/RELEASING.md) is for the maintainer.
