#!/usr/bin/env bash
# One-time setup for the dev container (runs as postCreateCommand).
set -euo pipefail

cd "$(dirname "$0")/.."

# The base image's Node 22 can lag behind; OpenMAIC needs >= 22.19.0
# (package.json engines). Upgrade in place to the latest Node 22 if needed.
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=19)?0:1)'; then
  echo "Upgrading Node $(node -v) to the latest 22.x"
  sudo npm install -g n
  sudo "$(npm prefix -g)/bin/n" 22
  hash -r
fi

# pnpm at the version pinned in package.json's packageManager field.
sudo corepack enable
corepack install

# Set KEY=VALUE in .env.local, replacing an existing (or commented) line.
set_env() {
  local key="$1" value="$2"
  if grep -Eq "^#? ?${key}=" .env.local; then
    sed -i -E "s|^#? ?${key}=.*|${key}=${value}|" .env.local
  else
    printf '%s=%s\n' "$key" "$value" >> .env.local
  fi
}

if [ ! -f .env.local ]; then
  cp .env.example .env.local
  set_env DATABASE_URL "postgres://openmaic:openmaic-dev@127.0.0.1:5432/openmaic"
  set_env NEXT_PUBLIC_WORKBENCH_ENABLED true
  set_env OPENMAIC_AGENT_RUNTIME_ENABLED true
  # Let the dev server answer the forwarded https://<name>-3000.app.github.dev URL.
  set_env OPENMAIC_DEV_ORIGINS "*.app.github.dev"
  # DEEPSEEK_API_KEY stays empty here on purpose: the Codespaces secret of the
  # same name is in the environment, and .env.local never overrides it.
  echo "Created .env.local"
fi

if [ ! -f openmaic.yml ]; then
  cp .devcontainer/openmaic.yml openmaic.yml
  echo "Created openmaic.yml"
fi

pnpm install

# Visualise videos need ffmpeg, and the headless Chrome that HyperFrames uses for
# checks, screenshots and renders needs these system libraries; a rebuild loses both.
sudo apt-get update -qq && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq \
  ffmpeg libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 \
  libatspi2.0-0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libpango-1.0-0 \
  libcairo2 libasound2 \
  || echo "NOTE: could not install ffmpeg/Chrome libraries; video checks and renders will fail."

if [ -z "${DEEPSEEK_API_KEY:-}" ]; then
  echo
  echo "NOTE: DEEPSEEK_API_KEY is not set. Add it as a Codespaces secret"
  echo "(GitHub > Settings > Codespaces > Secrets), then rebuild the codespace."
fi
