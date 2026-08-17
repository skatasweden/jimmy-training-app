#!/bin/sh
# Negative control for the workerd type guard (docs/RUNTIME-PARITY.md §2.3, SETUP.md §5):
# a file importing `node:fs` MUST fail `tsc --noEmit -p .`. If it passes, @types/node has leaked
# into the server/worker/tests type-check and Node-only code could merge unnoticed.
set -eu
cd "$(dirname "$0")/.."
GUARD=tests/unit/__node-guard-probe__.ts
trap 'rm -f "$GUARD"' EXIT
cat > "$GUARD" <<'TS'
import { readFileSync } from 'node:fs'
export const probe = typeof readFileSync
TS
if npx tsc --noEmit -p . >/tmp/node-guard.log 2>&1; then
  echo "FAIL: a node:fs import type-checked under tsconfig.json — the workerd guard is broken (@types/node leaked?)"
  exit 1
fi
if grep -q "node:fs" /tmp/node-guard.log; then
  echo "OK: node:fs import is rejected by tsc -p . (workerd guard is live)"
  exit 0
fi
echo "FAIL: tsc -p . failed for another reason — fix the tree first:"
cat /tmp/node-guard.log
exit 1
