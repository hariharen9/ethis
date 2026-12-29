# ethis

Edit any text file cleanly from the terminal. Only what you touch changes.

```sh
ethis README.md
ethis main.go
ethis config.yaml
```

A window opens with your file ready to edit—Markdown drawn like a page, code syntax-highlighted with matching brackets and code folding, plain text and commit messages kept raw. Edit it, press **Save and close**, and you are back in the terminal. Every line you didn't touch stays byte-for-byte identical: same spacing, same bullets, same BOM, same line endings.

`ethis` is built to be the best single-file editor from the terminal—fast, zero-config, minimal-diff, wait-and-return. It never tries to be an IDE.

## Install

With Go 1.26 or later (no Node needed):

```sh
go install github.com/hariharen9/ethis@latest
```

### Build from source

You need Go 1.26 or later, and Node with pnpm to rebuild the editor UI.

```sh
cd ui && pnpm install && cd ..
sh build.sh
go install .
```

`build.sh` writes the program to `bin/ethis`.

It opens in its own window with Chrome, Edge, Brave, Chromium or Vivaldi, and in a tab of your default browser otherwise.

## Use it

| Command | What it does |
| --- | --- |
| `ethis main.go` | Edit a code, config, or text file with syntax highlighting |
| `ethis notes.md` | Edit a Markdown file like a document, or start a new one |
| `ethis` | Edit the README in this folder |
| `ethis pr 42` | Edit a pull request description |
| `ethis pr` | Edit the description of this branch's pull request |
| `ethis issue 17` | Edit an issue description |
| `ethis https://github.com/owner/repo/pull/42` | The same, from a link |
| `some-command \| ethis -` | Edit piped text and print the result |
| `ethis --diff notes.md` | Print what you changed as a diff |

Pull requests and issues go through the [GitHub CLI](https://cli.github.com), with the account you are signed in to there. Saving updates the description on GitHub.

### In Markdown mode

- Type `/` for headings, lists, tables, code, callouts, toggles, diagrams, formulas and images.
- Select words for the format bar. `Ctrl+B`, `Ctrl+I`, `Ctrl+E` and `Ctrl+K` work too.
- Drag the handle beside a block to move it, or click it for more.
- Click a table cell to edit it. `Tab` moves on, and adds a row at the end.
- Paste from Word, a web page or an AI chat, and it becomes clean Markdown. A pasted screenshot is saved in an `images` folder next to the file.
- `Ctrl+/` toggles between the rich page and raw Markdown.

### In every file

- Automatic syntax highlighting for 100+ languages (loaded on demand), matching brackets, line numbers, and code folding.
- The blue line in the margin marks your changes. Click the change count to review them and undo any one.
- `Ctrl+F` finds text across the whole document—including inside tables and folded toggles.
- `Ctrl+S` saves, `Ctrl+Enter` saves and closes.

## Use it as your editor

```sh
gh config set editor ethis
git config --global core.editor ethis
```

Commit messages open as plain text, because `#` means a comment there.

### With AI agents and scripts

`ethis` waits until you close the window, so an agent can hand you a file and carry on when you are done. `--diff` prints exactly what you changed, in a form `git apply` accepts.

| Exit code | Meaning |
| --- | --- |
| 0 | Saved, or nothing was changed |
| 1 | Closed with edits discarded or left unsaved |
| 2 | Could not run |

Messages go to standard error, so standard output holds only the diff or the piped text.

## How it treats your files

- Opening and saving without editing never writes a different byte.
- If the file changes on disk or on GitHub while you edit, it asks. It never overwrites the other version silently.
- If the window closes with unsaved edits, they are kept in a temporary file and its path is printed.
- Files that are not UTF-8 are refused, because saving could damage them.
- Syntax it can't draw is shown as text.
- The editor is served on your own machine only, at a private address that stops working when you close it. Images that a document links to on the web are loaded from there, as they would be on GitHub.

## The website

`sh build.sh` also leaves a static site in `ui/dist`. Put that folder on any static host and people can open, edit, copy and export Markdown or code files in the browser. Files stay on their computer. Pull requests, issues and pasted screenshots need the terminal version.

## Work on it

```sh
sh test.sh
```

This runs the Go tests, the editor tests, and the browser tests, which drive the built program in your installed Chrome. GitHub is replaced by a stand-in, so no real repository is touched. The design rules are in [docs/DESIGN.md](docs/DESIGN.md).
