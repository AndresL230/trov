#!/usr/bin/env bash
# A bare Ubuntu VM (a Daytona sandbox, or any disposable machine) to a running, checked security range
# (docs/architecture/security-range.md). Run it from the root of a fresh clone:
#
#   git clone https://github.com/AndresL230/trov && cd trov && scripts/sec-range/daytona-bootstrap.sh
#
# It installs Node 22 (when missing or older) and pnpm, installs the dependencies, boots the range detached and runs
# its checks. Everything listens on 127.0.0.1: attack it from inside this machine.
#   --run    boot, check and stop (pnpm run sec) instead of leaving the range up
set -euo pipefail

cd "$(dirname "$0")/../.."
[ -f wrangler.toml ] || { echo "bootstrap: run this from a clone of the Trov repository" >&2; exit 1; }

NODE_MAJOR=22
have_node() { command -v node >/dev/null 2>&1 && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge "$NODE_MAJOR" ]; }
if ! have_node; then
  case "$(uname -m)" in
    x86_64) arch=x64 ;;
    aarch64|arm64) arch=arm64 ;;
    *) echo "bootstrap: unsupported architecture $(uname -m)" >&2; exit 1 ;;
  esac
  version="$(curl -fsSL https://nodejs.org/dist/latest-v${NODE_MAJOR}.x/SHASUMS256.txt | grep -o "node-v[0-9.]*-linux-${arch}.tar.xz" | head -1)"
  [ -n "$version" ] || { echo "bootstrap: could not find a Node ${NODE_MAJOR} build for linux-${arch}" >&2; exit 1; }
  echo "bootstrap: installing ${version%.tar.xz} under ~/.local/node…"
  mkdir -p "$HOME/.local/node"
  curl -fsSL "https://nodejs.org/dist/latest-v${NODE_MAJOR}.x/${version}" -o /tmp/node.tar.xz
  ( cd /tmp && curl -fsSL "https://nodejs.org/dist/latest-v${NODE_MAJOR}.x/SHASUMS256.txt" | grep " ${version}\$" | sed "s| ${version}| node.tar.xz|" | sha256sum -c - )
  tar -xJf /tmp/node.tar.xz -C "$HOME/.local/node" --strip-components=1
  export PATH="$HOME/.local/node/bin:$PATH"
  grep -q '.local/node/bin' "$HOME/.profile" 2>/dev/null || echo 'export PATH="$HOME/.local/node/bin:$PATH"' >> "$HOME/.profile"
fi
command -v pnpm >/dev/null 2>&1 || { corepack enable >/dev/null 2>&1 && corepack prepare --activate >/dev/null 2>&1; } || npm install -g pnpm@10
command -v python3 >/dev/null 2>&1 || echo "bootstrap: python3 is missing; the range-app profile's start command will fail (the range itself still boots)" >&2

echo "bootstrap: installing dependencies…"
pnpm install --frozen-lockfile

if [ "${1:-}" = "--run" ]; then
  exec pnpm run sec
fi
pnpm run sec:up -- --detach
pnpm run sec:check
echo "bootstrap: the range is up. Personas and credentials: .sec-range/stack.json   Stop it: pnpm run sec:down"
