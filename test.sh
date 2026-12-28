#!/bin/sh
# Run every check. The browser checks use the built program and your installed Chrome.
cd "$(dirname "$0")" || exit 1
sh build.sh || exit 1
shots=$(mktemp -d)
command -v cygpath >/dev/null && shots=$(cygpath -m "$shots")
status=0
go vet ./... & a=$!
go test ./internal/... & b=$!
(cd ui && npx vitest run --reporter=dot) & c=$!
(cd ui && npx svelte-check --tsconfig ./tsconfig.json --fail-on-warnings) & d=$!
for p in $a $b $c $d; do wait $p || status=1; done
node ui/tests/e2e/edit.mjs & a=$!
node ui/tests/e2e/callers.mjs "$shots" & b=$!
node ui/tests/e2e/web.mjs "$shots" & c=$!
for p in $a $b $c; do wait $p || status=1; done
node ui/tests/e2e/corpus.mjs 40 || status=1
exit $status
