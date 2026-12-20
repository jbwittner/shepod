#!/usr/bin/env bash
# Publishes the npm tarballs packed by the verify job to the GitHub npm registry:
# publish-npm.sh <version> <dist-tag>.
# A version already on the registry is skipped, so that a rerun after a partial publish succeeds.
set -euo pipefail

version="$1"
dist_tag="$2"

# The contract first: the agent depends on its exact version.
for package in agent-protocol agent; do
  name="@jbwittner/shepod-${package}"
  tarball="./npm-packages/jbwittner-shepod-${package}-${version}.tgz"
  # npm view prints the version when it exists, and nothing when the package or the version does not.
  published="$(npm view "${name}@${version}" version 2>/dev/null || true)"
  if [ "${published}" = "${version}" ]; then
    echo "${name}@${version} is already published: skipped"
  else
    npm publish "${tarball}" --tag "${dist_tag}"
  fi
done
