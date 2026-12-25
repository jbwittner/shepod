#!/usr/bin/env bash
# Installs the packed npm packages in an empty folder, as on a VM, and starts shepod-agent from there:
# start-packed-agent.sh <folder of the tarballs> <version>. It passes once /livez answers.
set -euo pipefail

packages="$(cd "$1" && pwd)"
version="$2"
port=8082
folder="$(mktemp -d)"
agent=""

# Shows the logs when it failed, then stops the agent and removes the folder.
clean_up() {
  status=$?
  if [ -n "${agent}" ]; then
    kill "${agent}" 2>/dev/null || true
    wait "${agent}" 2>/dev/null || true
  fi
  if [ "${status}" -ne 0 ] && [ -f "${folder}/agent.log" ]; then
    cat "${folder}/agent.log"
  fi
  rm -rf "${folder}"
  exit "${status}"
}
trap clean_up EXIT

cd "${folder}"
npm init --yes >/dev/null
npm install --no-audit --no-fund \
  "${packages}/jbwittner-shepod-common-${version}.tgz" \
  "${packages}/jbwittner-shepod-agent-${version}.tgz"

# Its own home folder, and a core that does not exist: /livez must not depend on it.
mkdir home
env HOME="${folder}/home" \
  SHEPOD_AGENT_NAME=packed \
  SHEPOD_CORE_URL=ws://127.0.0.1:9 \
  SHEPOD_CORE_TOKEN=made-up-token-of-the-start-check \
  SHEPOD_PROVIDER=claude-code \
  SHEPOD_MODEL=claude-opus-5-6 \
  ./node_modules/.bin/shepod-agent >agent.log 2>&1 &
agent=$!

curl --fail --silent --show-error --retry 60 --retry-delay 1 --retry-all-errors \
  "http://127.0.0.1:${port}/livez"
echo
# Another program could answer on this port: the agent itself must still be there.
kill -0 "${agent}"
echo "The packed agent starts."
