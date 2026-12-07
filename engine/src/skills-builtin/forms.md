---
name: forms
description: Filling in a form in an app or web page (text fields, dropdowns, checkboxes, then submit). Read before filling more than one field with desktop_ tools.
---

# Filling in a form

## Before you start
- Know every value before touching the form. If the user didn't give one and it isn't obvious, ask first, all at once, not one field at a time.
- Never enter passwords, card or bank numbers, or ID numbers. The user types those.

## Fill
1. `desktop_observe` the form (drill into it with `root=<ref>` on a big page). Match each field by its label, not by its position.
2. For each field, act **once**:
   - text: `set_value` with the full text. It doesn't move the window or the caret. Use `type` only when `set_value` fails (some fields need real keystrokes, e.g. ones that autocomplete).
   - dropdown: `select` with the option's visible text.
   - checkbox or switch: `check` / `uncheck` (never `toggle`, which flips whatever state it is in).
   - date or masked fields: type the value in the format the field shows.
3. Read the outline the action returns: the field's value should be what you set. If the app reformatted it (e.g. a phone number), that's fine. If it is empty or wrong, try `type` once, then ask.

## Check, then submit
- Observe once more and read every field back. Fix only what is wrong.
- Look for error text near fields ("required", "invalid") before submitting.
- **Submitting, sending, booking or paying is the user's call.** Unless they clearly asked you to submit, stop with the form filled and say "Ready to submit; shall I?".
- After submitting, wait for the confirmation (`desktop_wait` for its text) and report what it says.

## When it doesn't work
- A field that won't take a value after two tries: stop and tell the user which field and what happened.
- The form changed after a choice (new fields appeared): observe again before going on; old refs may be stale.

## Finish
Say what you filled in and whether it was submitted. If you stopped before submitting, say what is left for the user.
