#!/usr/bin/env bash
# Publish dsh-service-panel to the public npm registry.
# Usage: NPM_TOKEN=npm_xxx ./scripts/publish.sh [--dry-run]
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ -z "${NPM_TOKEN:-}" ]]; then
  echo "NPM_TOKEN is required (npm Automation token)." >&2
  echo "Create one at https://www.npmjs.com/settings/~/tokens" >&2
  exit 1
fi

# The machine default is a read-only mirror, so pin the publish registry.
REGISTRY="https://registry.npmjs.org"
ARGS=(--registry "$REGISTRY" --access public)
if [[ "${1:-}" == "--dry-run" ]]; then
  ARGS+=(--dry-run)
fi

echo "publishing $(node -p "require('./package.json').name")@$(node -p "require('./package.json').version") -> $REGISTRY"

# The token is passed as a CLI flag so it never lands in a file on disk.
npm publish "${ARGS[@]}" "--//registry.npmjs.org/:_authToken=${NPM_TOKEN}"
echo "done."
