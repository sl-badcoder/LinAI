#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
command -v node >/dev/null || { echo 'Install Node.js 20.18+ first.'; exit 1; }
node -e 'let [a,b]=process.versions.node.split(".").map(Number); if(a<20||(a===20&&b<18))process.exit(1)' || { echo 'Node.js 20.18+ is required.'; exit 1; }
if [ ! -d node_modules ]; then npm ci; fi
if [ ! -f .env ]; then npm run setup; fi
export OPEN_BROWSER=1
exec npm start
