#!/usr/bin/env bash
# Starts the Compose deployment as a user does, from a copy of its two files, with images already built:
# start-deployment.sh <image prefix> <tag>. Checks that the core is ready, that the agent lives and that
# it is connected to the core, then removes everything. No Claude token: the agent is never ready.
set -euo pipefail

export SHEPOD_IMAGE_PREFIX="$1"
export SHEPOD_VERSION="$2"
export SHEPOD_HTTP_PORT="${SHEPOD_HTTP_PORT:-18080}"
# Never the project named "shepod", which may be the real one of this machine.
export COMPOSE_PROJECT_NAME="shepod-start-check"

source_folder="$(cd "$(dirname "$0")/../../deploy/compose" && pwd)"
folder="$(mktemp -d)"

# Shows why it failed, then removes the containers, their volumes and the copy.
clean_up() {
  status=$?
  if [ "${status}" -ne 0 ]; then
    docker compose ps --all || true
    docker compose logs --no-color --tail 100 || true
  fi
  docker compose down --volumes --timeout 10 || true
  rm -rf "${folder}"
  exit "${status}"
}

cp "${source_folder}/compose.yaml" "${source_folder}/init-secrets.sh" "${folder}/"
cd "${folder}"
trap clean_up EXIT
./init-secrets.sh demo

docker compose up --detach --pull missing --wait --wait-timeout 120 core
curl --fail --silent --show-error "http://127.0.0.1:${SHEPOD_HTTP_PORT}/readyz"
echo
docker compose up --detach --pull missing agent-demo

# Runs in the agent's container: /livez answers, and /status says that the core accepted the agent.
docker compose exec --no-TTY agent-demo node --input-type=module --eval '
  const DEADLINE_MS = Date.now() + 60_000;
  const headers = { Authorization: `Bearer ${process.env.SHEPOD_CORE_TOKEN}` };
  let state = "no answer";
  while (state !== "connected" && Date.now() < DEADLINE_MS) {
    try {
      const live = await fetch("http://127.0.0.1:8082/livez");
      const status = await fetch("http://127.0.0.1:8082/status", { headers });
      const body = await status.json();
      state = live.ok ? body.connection.state : `livez ${live.status}`;
    } catch (error) {
      state = String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  console.log(`agent: ${state}`);
  process.exitCode = state === "connected" ? 0 : 1;
'
echo "The deployment starts."
