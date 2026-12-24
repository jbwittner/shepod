#!/bin/sh
# Writes into .env the secrets it does not hold yet: Postgres' password, the access token of the sign-in page, and the
# core token of each agent given as argument:
#   ./init-secrets.sh demo
# Docker Compose reads .env next to compose.yaml and passes these values to the containers as environment variables.
# Existing values are kept, so running the script again changes nothing. A secret still in the secrets/ folder of an
# older version is taken from there, so that Postgres keeps the password its volume was created with.
# The Claude token cannot be generated: while .env does not hold it, the script says how to get it. With
# SHEPOD_PROVIDER=codex in .env, "demo" needs none: it says how to log in instead.
set -eu
cd "$(dirname "$0")"
[ "$#" -gt 0 ] || { echo "usage: $0 <agent>..." >&2; exit 1; }
touch .env
chmod 600 .env
# A file edited by hand may lack its last line break: the first secret added would join the last value.
[ -z "$(tail -c 1 .env)" ] || echo >> .env

# Appends NAME=value to .env, unless NAME is already there, in any form that value_of reads: a second line would win.
# The value is that of this older secret file when it exists, otherwise a new hex one, so that the database URL needs
# no encoding.
add() {
  name="$1"
  old_file="$2"
  if grep -qE "^[[:space:]]*(export[[:space:]]+)?${name}[[:space:]]*[=:]" .env; then
    echo "kept    ${name}"
  else
    if [ -s "$old_file" ]; then
      value="$(tr -d '[:space:]' < "$old_file")"
    else
      value="$(openssl rand -hex 32)"
    fi
    printf '%s=%s\n' "$name" "$value" >> .env
    echo "created ${name}"
  fi
}

# The value of NAME in .env, for the usual forms that Docker Compose accepts, "NAME: value" included: the last one,
# without its quotes nor its comment. A ${VARIABLE} in it is not followed. Never print it: it may be a secret.
value_of() {
  sed -nE "s/^[[:space:]]*(export[[:space:]]+)?$1[[:space:]]*[=:][[:space:]]*//p" .env | tail -n 1 |
    sed -E "s/^\"([^\"]*)\".*/\1/; t
      s/^'([^']*)'.*/\1/; t
      s/^#.*//; s/[[:space:]]+#.*//; s/[[:space:]]+$//"
}

add POSTGRES_PASSWORD secrets/postgres_password
add SHEPOD_FRONT_TOKEN secrets/front_token
for agent in "$@"; do
  # An agent name is a DNS label: in a variable name, its dashes become underscores.
  variable="SHEPOD_CORE_TOKEN_$(printf '%s' "$agent" | tr 'a-z-' 'A-Z_')"
  add "$variable" "secrets/core_token_${agent}"
done

provider="$(value_of SHEPOD_PROVIDER)"
claude_token="$(value_of SHEPOD_CLAUDE_OAUTH_TOKEN)"
if [ "$provider" = codex ]; then
  if [ -n "$claude_token" ]; then
    echo "remove  the line SHEPOD_CLAUDE_OAUTH_TOKEN of the service agent-demo in compose.yaml, if it is still there: with"
    echo "        it, an agent codex is not ready. The one of .env may stay, for your agents claude-code."
  fi
  echo "log in  to ChatGPT, once the agent runs: docker compose exec agent-demo codex login --device-auth"
elif [ -z "$claude_token" ]; then
  echo "missing SHEPOD_CLAUDE_OAUTH_TOKEN: the agents need it to answer, and only you can create it."
  echo "        Run 'claude setup-token' on your machine, then add to .env: SHEPOD_CLAUDE_OAUTH_TOKEN=<the token>"
fi
