---
name: browser
description: Operating a website in the user's browser (open a page, click through it, read what it shows). Read before using desktop_ tools on a browser window.
---

# Operating a website

## First: does it need the browser at all?
- To **read** a page or find a fact, use `web_fetch` (or `web_search`). It is faster and doesn't touch the screen.
- Use the browser only when the user wants it done **in** the browser: clicking, signing in themselves, a page that needs their session.

## Get to the page
1. `open` the URL. The browser comes to the front, usually as a new tab in an existing window.
2. `desktop_windows`: find the browser window by its title (the page title). Use its id with every later desktop_ call. "The window" (no id) is the one the user was in before, often not the browser.
3. `desktop_wait` with `text` set to something the page shows when loaded (a heading, a button). Don't observe in a loop: a browser's first read is thin while it builds its tree.

## The loop: observe, act once, check
- `desktop_observe` the window. Pages are big: you get a shallow map; drill into the main content with `root=<ref>`.
- Act on one ref: `click` for links and buttons, `set_value` for fields (see the forms skill).
- Read the fresh outline the action returns. Did the page change the way you expected? If yes, next step. If not, find out why before trying again.
- To go to another address: `desktop_press` `ctrl+l`, then `set_value` or type the address, then `return`.

## When it doesn't work
- **Same result twice: change approach.** Another control, scroll the target into view (`scroll_to`), drill in, or `desktop_wait` for specific text. Never send the same click a third time.
- **"Covered" or thin outline:** the browser is behind other windows and paused. `desktop_window focus` it (it takes the foreground from the user), or ask the user to bring it forward.
- **STALE_REF:** the page changed. Observe again and use the new ref.
- **Sign-in pages, CAPTCHAs, payment, "Are you sure?" dialogs:** stop and ask the user. Never type passwords or card numbers, never solve a CAPTCHA, never buy, send or delete without the user saying so in this conversation.

## Finish
Say in one or two sentences what you did and what the page shows now. If you stopped, say where and what the user should do.
