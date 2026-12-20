#!/usr/bin/env bash
set -euo pipefail
export PATH="$HOME/.local/bin:$PATH"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if systemctl --user is-active --quiet playwright-sense.service 2>/dev/null; then
  xdg-open http://127.0.0.1:4173 >/dev/null 2>&1 &
  exit 0
fi

if systemctl --user list-unit-files playwright-sense.service >/dev/null 2>&1; then
  systemctl --user start playwright-sense.service
  sleep 2
  xdg-open http://127.0.0.1:4173 >/dev/null 2>&1 &
  exit 0
fi

if ! curl -s http://127.0.0.1:5173 >/dev/null 2>&1; then
  nohup npm run dev >/tmp/devtest-ai.log 2>&1 &
  sleep 3
fi
xdg-open http://127.0.0.1:5173 >/dev/null 2>&1 &
