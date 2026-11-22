#!/usr/bin/env bash
# Runs the e2e suite (playwright, e2e/*.spec.ts) inside WSL on a Linux copy of the work tree.
#
# Why a copy: node_modules installed on Windows do not run in Linux, and the repo on /mnt/c is slow. The copy holds migrate-web,
# contracts-migrate and the three tools folders the suite imports. Git stays in the Windows work tree: this script only reads it.
#
# From Git Bash on Windows, with W set to the repo root as WSL sees it (the folder that holds migrate-web, under /mnt/c/...):
#   MSYS_NO_PATHCONV=1 wsl -d Ubuntu -u root -- bash -c "tr -d '\r' < $W/migrate-web/scripts/e2e-wsl.sh | MIGRATE_SRC=$W bash -s --"
# Inside WSL: bash migrate-web/scripts/e2e-wsl.sh
# Arguments after `--` go to playwright, for example `e2e/team.spec.ts` or `-g "wrong chain"`.
#
# Settings (all optional):
#   MIGRATE_SRC      the repo root as WSL sees it (/mnt/c/...). Needed when the script is piped; else taken from its own path.
#   MIGRATE_E2E_DIR  where the Linux copy lives. Default /root/migrate-e2e.
#   ARC_RPC_URL      the Arc endpoint the fork reads from. Default: Arc's public endpoint. Never printed.
#   ARC_ANVIL        Circle's arc-anvil. Default: ~/.arc-foundry/v0.8.0-2/bin/arc-anvil, else /root/arc-foundry/bin/anvil.
#   NODE_BIN         the folder holding node 24. Default /opt/node-v24.22.2/bin.
#   MIGRATE_WEB_SHOTS_DIR  where shot() writes. Default <copy>/shots, so docs/migrate/ui is never touched.
set -euo pipefail

SRC="${MIGRATE_SRC:-}"
if [ -z "$SRC" ]; then
  case "${BASH_SOURCE[0]:-}" in
    */scripts/e2e-wsl.sh) SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)" ;;
    *) echo "MIGRATE_SRC is not set (the repo root as WSL sees it)"; exit 2 ;;
  esac
fi
[ -d "$SRC/migrate-web/e2e" ] || { echo "no migrate-web/e2e under MIGRATE_SRC"; exit 2; }
DEST="${MIGRATE_E2E_DIR:-/root/migrate-e2e}"
export PATH="${NODE_BIN:-/opt/node-v24.22.2/bin}:$PATH"
node --version >/dev/null

# 1. The copy. No node_modules, no build output, no env files (the page's settings come from e2e/global-setup.ts).
mkdir -p "$DEST/tools" "$DEST/logs"
sync_dir() {
  rsync -a --delete --exclude node_modules --exclude dist --exclude .state --exclude test-results --exclude playwright-report \
    --exclude '.env' --exclude '.env.*' --include '.env.example' --exclude cache "$SRC/$1/" "$DEST/$1/" </dev/null
}
sync_dir migrate-web
sync_dir contracts-migrate
for t in migrate-checks migrate-snapshot deploy-config; do sync_dir "tools/$t"; done
[ -f "$DEST/contracts-migrate/out/ArgusMigration.sol/ArgusMigration.json" ] || { echo "contracts-migrate/out is missing: run forge build in contracts-migrate first"; exit 2; }

# 2. Dependencies, installed again only when a lockfile changed.
install_if_changed() {
  local dir="$DEST/$1" sum
  sum="$(sha256sum "$dir/package-lock.json" | cut -d' ' -f1)"
  if [ ! -d "$dir/node_modules" ] || [ "$(cat "$dir/node_modules/.lock-sum" 2>/dev/null)" != "$sum" ]; then
    echo "npm ci in $1"
    (cd "$dir" && npm ci --no-audit --no-fund </dev/null >"$DEST/logs/npm-ci-$(basename "$1").log" 2>&1) || { tail -20 "$DEST/logs/npm-ci-$(basename "$1").log"; exit 2; }
    echo "$sum" >"$dir/node_modules/.lock-sum"
  fi
}
install_if_changed migrate-web
install_if_changed tools/migrate-checks

# 3. Google Chrome (playwright.config.ts uses channel "chrome"). Installed once, by playwright's own installer.
if ! command -v google-chrome >/dev/null 2>&1 && [ ! -x /opt/google/chrome/chrome ]; then
  echo "installing Google Chrome for playwright"
  (cd "$DEST/migrate-web" && npx playwright install chrome </dev/null >"$DEST/logs/chrome-install.log" 2>&1) || { tail -20 "$DEST/logs/chrome-install.log"; exit 2; }
fi

# 4. The fork's settings.
export ARC_RPC_URL="${ARC_RPC_URL:-https://rpc.mainnet.arc.io}"
if [ -z "${ARC_ANVIL:-}" ] && [ ! -x "$HOME/.arc-foundry/v0.8.0-2/bin/arc-anvil" ]; then export ARC_ANVIL=/root/arc-foundry/bin/anvil; fi
export MIGRATE_WEB_SHOTS_DIR="${MIGRATE_WEB_SHOTS_DIR:-$DEST/shots}"
mkdir -p "$MIGRATE_WEB_SHOTS_DIR"

# 5. The suite. stdin is /dev/null so a piped copy of this script is never read by a child.
cd "$DEST/migrate-web"
set +e
npx playwright test "$@" </dev/null
rc=$?
set -e
echo "e2e exit code $rc (screenshots in $MIGRATE_WEB_SHOTS_DIR, failure traces in $DEST/migrate-web/test-results)"
exit $rc
