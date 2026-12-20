#!/bin/sh
# Creates the core token of each agent given as argument, if it does not exist yet:
#   ./init-secrets.sh demo
# The same file is mounted in the core (core_tokens/<agent>) and in the agent (core_token).
set -eu
cd "$(dirname "$0")"
[ "$#" -gt 0 ] || { echo "usage: $0 <agent>..." >&2; exit 1; }
mkdir -p secrets
chmod 700 secrets
for agent in "$@"; do
  file="secrets/core_token_${agent}"
  if [ -s "$file" ]; then
    echo "kept    $file"
  else
    # Readable inside the containers (user uid 1000); the secrets/ folder itself stays private.
    openssl rand -hex 32 > "$file"
    chmod 644 "$file"
    echo "created $file"
  fi
done
