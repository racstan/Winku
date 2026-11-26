---
name: files
description: Working with the user's files and folders (find, read, rename, move, organise, edit). Read before changing more than one file.
---

# Working with files

## Use file tools, not the screen
Finding, reading, moving or editing files goes through `ls`, `find`, `read`, `write`, `edit` and the shell, never by clicking through Explorer with desktop_ tools.

## Look first
1. Find what is there: `ls` or `find` (and `grep` for content, when you have it). Paths start in the user's home folder.
2. Read before you change. For a batch (rename 30 photos), list exactly what will happen first.
3. Check for clashes: a file with the target name already there, open documents, read-only files.

## Change carefully
- One clear operation at a time; for a batch, one command that does the whole batch, after the list above.
- **Never delete** without the user saying so in this conversation. When they do, name what goes and use the Recycle Bin: PowerShell's `Remove-Item` deletes for good, while `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($path, 'OnlyErrorDialogs', 'SendToRecycleBin')` can be undone.
- Don't overwrite: rename to "name (2)" or ask.
- Edit text files with `edit` (exact replacements), not by rewriting the whole file.

## Check
- After changing, list or read again and compare with what you meant to do.
- If a command failed half-way, say which files changed and which didn't, before trying anything else.

## When it doesn't work
- The same error twice (access denied, file in use, path not found): stop and tell the user what blocks it. Don't retry with ever-wider permissions or force flags.

## Finish
Say what changed in a sentence (e.g. "Renamed 28 photos to 2026-11-… ; 2 were skipped because the names were taken").
