---
name: desktop-apps
description: Operating a desktop app with the desktop_ tools (menus, dialogs, buttons, keyboard shortcuts, saving). Read before a task of more than one or two actions in an app.
---

# Operating a desktop app

## Which window
- "The window" (no `window` id) is the one the user was in before summoning you; it stays the same for this whole reply.
- For any other app: `desktop_windows`, then pass its id. To start one: `desktop_window launch` (notepad, mspaint, charmap or a full .exe path) or `open` and then `desktop_windows`.
- A minimized window can't be read: `desktop_window restore` first.

## The loop: observe, act once, check
1. `desktop_observe`. Find the control by its role and name (`button "Save"`, `menuitem "File"`).
2. Act on its ref once. Prefer headless actions (`click`, `set_value`, `select`, `check`, `expand`): they don't move the mouse or steal the user's focus. `type`, `desktop_press`, double or right click and focus use real input and bring the window to the front.
3. Read the outline the action returns. Menus and dialogs: observe with `surface=menu` or `surface=sheet` when one is open.
4. Use `desktop_wait` with text or a role for anything that takes time (a dialog opening, a save finishing), not repeated observes.

## Shortcuts
`desktop_press` is fine for well-known shortcuts (`ctrl+s`, `ctrl+z`, `escape`, `return`, `tab`). Check the result: a shortcut can open a dialog you then need to handle.

## When it doesn't work
- **Same result twice: change approach** (the menu instead of a shortcut, another control, drill in). Don't repeat a third time.
- **The user is working too:** if a result says they clicked or typed in this window, look again before typing or pressing keys there. Work in other windows is fine.
- **A failed action that may have landed** ("delivered_unverified", or a "retry: unsafe" error): observe before trying again, so nothing happens twice.
- **Dialogs you didn't expect** (save changes?, overwrite?, admin prompt): stop and ask, unless the user's request already answers it.
- Never close an app with unsaved work, and never confirm deleting anything, unless the user said so.

## Finish
One or two sentences: what you did and what the window shows now.
