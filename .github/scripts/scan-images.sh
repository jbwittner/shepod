#!/usr/bin/env bash
# Scans local images for known vulnerabilities: scan-images.sh <image>...
# Prints the high and critical ones that have a fix, and fails for a critical one only: the high ones
# are most often in the npm that comes with Node's image, which its next version corrects.
set -euo pipefail

trivy="ghcr.io/aquasecurity/trivy:0.77.0@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36"
folder="$(mktemp -d)"
trap 'rm -rf "${folder}"' EXIT
mkdir "${folder}/cache"

# Runs Trivy as this user, so that the files it leaves can be removed.
run_trivy() {
  docker run --rm --user "$(id -u):$(id -g)" --volume "${folder}:/work" "${trivy}" \
    --cache-dir /work/cache --quiet "$@"
}

for image in "$@"; do
  echo "== ${image}"
  docker save "${image}" --output "${folder}/image.tar"
  run_trivy image --input /work/image.tar --scanners vuln --ignore-unfixed \
    --severity HIGH,CRITICAL --format json --output /work/report.json
  run_trivy convert --format table /work/report.json
  run_trivy convert --format table --severity CRITICAL --exit-code 1 /work/report.json >/dev/null
done
