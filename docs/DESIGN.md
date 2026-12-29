# ethis: design record

Approved 2026-12-28. Evolved from `mdthis` to `ethis` on 2026-12-29.

## Intent
Editing any single file from the terminal should be fast, clean, and fearless. `ethis file`
opens a rich, focused single-file editor (Notion-like for Markdown, syntax-highlighted with
matching brackets and folding for code/config, plain text for commit messages), waits until
you close it, and changes only what you touched.

**Never compete with an IDE.** No file trees, no tabs, no terminals, no LSP bloat. One file,
zero config, minimal diff, wait and return.

## Approaches considered
| Approach | Trade-off | Result |
|---|---|---|
| Raw text is the document, rich view drawn on top (CodeMirror 6) | Exact edits; tables and cursor behaviour are harder | **Chosen** |
| Block tree, rewriting only edited blocks | More natural blocks; can reformat the block you edit | Rejected |
| Existing rich editor (Milkdown, Tiptap) | Fast; writes the whole file back out | Rejected |
| Bundle Chromium/Electron | 100-300 MB binary, kills `go install` | Rejected |

## Rules that must hold
1. Opening and saving without editing writes identical bytes: BOM, mixed line endings, final newline.
2. An edit changes only the lines it touches. A table cell edit changes one row.
3. A file that is not valid UTF-8 is refused, because it could not be saved safely.
4. Nothing on disk or on GitHub is overwritten if it changed since it was opened.
5. Closing with unsaved edits never loses them: a recovery copy is written and the exit code is 1.
6. Syntax the editor cannot draw is shown as text and left alone.
7. The server listens on 127.0.0.1 only, behind a random token, and checks Host and Origin.

## Parts
- `main.go`, `internal/`: command line, session server, file and GitHub sources, diff.
- `ui/src/core/`: pure text logic (line endings, tables, blocks, inline marks, merge).
- `ui/src/editor/`: CodeMirror parser extensions, dynamic language loading, live view, widgets, commands, paste.
- `ui/src/components/`: menus, review, conflict screens.
- `ui/src/session.ts`: talks to the terminal session, or to browser files on the website.
  One build serves both.

## Exit codes
0 saved or unchanged, 1 closed with edits discarded or unsaved, 2 could not run.

## Not in this version
Accounts, sync, collaboration, AI chat, margin comments, file trees, tabs, LSP, bundled browser.

## Look
Subject: proofreading. The accent is non-photo blue, the pencil editors use for marks that
do not appear in print, which is what hidden Markdown syntax is. Review uses a blue pencil for
additions and a red pencil for deletions. Schibsted Grotesk for text, Commit Mono for code.
