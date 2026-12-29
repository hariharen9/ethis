# To do: finish and release mdthis

Status on 2026-12-28: version 0.1.0 is built and all tests pass on Windows. Nothing is installed, committed or published.

## Decide first

- [ ] GitHub account or organization for the repo
- [ ] Public or private
- [ ] License
- [ ] Check that the name `mdthis` is free on GitHub, Scoop and Homebrew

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
- [ ] Set the module path in `go.mod` to the repo address (it is `mdthis` now), and update the imports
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
