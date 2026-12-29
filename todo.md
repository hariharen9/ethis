# To do: finish and release ethis

Status on 2026-12-29: renamed to `ethis` with syntax-highlighted code/text mode and document-wide Find (including tables). Ready to push to `github.com/hariharen9/ethis`.

## Decide first

- [ ] GitHub account or organization for the repo
- [ ] Public or private
- [x] License (MIT)
- [x] Name `ethis` available on GitHub, Scoop and Homebrew
- [x] Make Find (`Ctrl+F`) show matches inside tables and folded toggles
- [x] Set the module path in `go.mod` to `github.com/hariharen9/ethis`, update imports, and track `ui/dist` for `go install`

## Finish

- [ ] Install it here with `go install .` and use it on real work for a few days
- [ ] Edit a real pull request and a real issue (only tested against a stand-in for GitHub so far)
- [ ] Run it on a Mac and on Linux (it builds for both, but has never been run there)
- [ ] Paste from Word itself (only tested with sample content)
- [ ] Make Find (`Ctrl+F`) show matches inside tables; today it only does in raw Markdown

## Release

- [ ] `git init` and first commit
- [ ] Create the GitHub repo and push
- [ ] Add the license file, and a screenshot or short recording to the README
- [x] Set the module path in `go.mod` to `github.com/hariharen9/ethis` and update imports
- [ ] Run `test.sh` automatically on every push
- [ ] Build downloads for Windows, Mac and Linux for each version, and publish them on GitHub Releases
- [ ] Take the version number from the release tag (it is fixed in `main.go` now)
- [ ] Decide on code signing: without it, Windows and Mac may warn people on first open
- [ ] Add Scoop (Windows) and Homebrew (Mac) packages
- [ ] Rewrite the README's install section around the downloads and packages
- [ ] Put `ui/dist` on a static host as the website

## Good to know

- `go install github.com/...` will not work for other people while the built editor (`ui/dist`) is left out of git. Release downloads avoid this.
- `sh build.sh` builds everything. `sh test.sh` runs every test in under a minute and needs Chrome.
- The rules the code must keep are in `docs/DESIGN.md`.
