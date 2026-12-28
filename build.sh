#!/bin/sh
# Build the UI, then the single program that contains it.
set -e
cd "$(dirname "$0")"
(cd ui && npx vite build --logLevel warn)
go build -trimpath -ldflags "-s -w" -o "bin/mdthis$(go env GOEXE)" .
