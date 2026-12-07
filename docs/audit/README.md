# Winku 1.0 feature audit

A read-only review of the code against docs/SPEC.md, ARCHITECTURE.md, USING.md and PRIVACY.md, split by area. Each file stands alone and has a summary, a feature table, numbered findings with file and line evidence, docs drift, and what could not be checked. Nothing was run on a Mac or Linux machine and no cargo builds or tests were run, so findings that need a running app are marked Unverified.

Date: 2026-12-07. Commit audited: `21f7ddc`.

| File | Area | High | Medium | Low |
|---|---|---|---|---|
| [aiaudit.md](aiaudit.md) | Agent engine (`engine/src`) | 0 | 5 | 8 |
| [backendaudit.md](backendaudit.md) | Rust shell (`app/src-tauri`) | 0 | 1 | 8 |
| [settingsaudit.md](settingsaudit.md) | Settings end to end | 0 | 2 | 6 |
| [uiuxaudit.md](uiuxaudit.md) | User-facing surfaces | 0 | 3 | 7 |
