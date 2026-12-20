#!/bin/sh
# Creates the secrets that do not exist yet: Postgres' password and URL, and the core token of each agent given as argument:
#   ./init-secrets.sh demo
# The same token file is mounted in the core (core_tokens/<agent>) and in the agent (core_token).
# Existing files are kept, so running the script again changes nothing.
set -eu
cd "$(dirname "$0")"
[ "$#" -gt 0 ] || { echo "usage: $0 <agent>..." >&2; exit 1; }
mkdir -p secrets
chmod 700 secrets

# Writes a new secret into this file, unless it already holds one.
# Readable inside the containers (Postgres' or node's user); the secrets/ folder itself stays private.
create() {
  file="$1"
  value="$2"
  if [ -s "$file" ]; then
    echo "kept    $file"
  else
    printf '%s\n' "$value" > "$file"
    chmod 644 "$file"
    echo "created $file"
  fi
}

# A hex password, so that the URL needs no encoding.
create secrets/postgres_password "$(openssl rand -hex 32)"
create secrets/database_url "postgres://shepod:$(cat secrets/postgres_password)@postgres:5432/shepod"

for agent in "$@"; do
  create "secrets/core_token_${agent}" "$(openssl rand -hex 32)"
done
