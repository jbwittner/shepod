# Release workflow: deferred design

Status: **deferred.** Not built yet; to be picked up when the project needs versioned releases. The CI that exists today is described in the V1 design, section 8, "Branches and continuous integration".

## Intent

Publish a version of Shepod (images and npm packages) on demand, with the exact version of the `package.json` files. Deployment manifests can then pin a semver version, as the V1 design asks: `main-<date>-<sha>` is not one.

## What is already decided, and stays true

- A single long-lived branch, `main`. Every change, a version change included, goes through a pull request.
- The version is the `version` field of the `package.json` files, the same in every package. `pnpm check` fails if two packages disagree.
- One version for the whole project (V1 design, section 8): core, agent and contract are released together.
- No moving image tag (`latest`, `main-latest`).

## The chosen approach: a manual workflow (option A)

1. **The version changes through a pull request:** for example `0.1.0` becomes `0.2.0` in every `package.json`. `pnpm check` catches a package that was forgotten.
2. **Once it is merged,** the owner runs `release.yml` by hand from the Actions tab, on `main`, with no input. The workflow:
   1. refuses to run from another branch than `main`;
   2. reads the version from the `package.json` files;
   3. stops if the tag `vX.Y.Z` already exists;
   4. runs the three verification jobs (`pnpm check`, gitleaks, image build);
   5. publishes the core and agent images for amd64 and arm64 to ghcr.io, tagged `X.Y.Z`;
   6. publishes `@jbwittner/shepod-agent` and `@jbwittner/shepod-agent-protocol` to the GitHub npm registry as `X.Y.Z`, under the dist-tag `latest`. This is the only place where `latest` is used: it is what a plain `npm install @jbwittner/shepod-agent` installs;
   7. tags the commit `vX.Y.Z` and creates the GitHub release, with notes generated from the pull requests merged since the previous tag.
3. **The tag is created last.** If a step fails, nothing needs cleaning up: fix the cause and run the workflow again.
4. **A release fails if publishing fails,** like the publication on `main`. A release must never be half published.

### Why this option

- Nothing is published without the owner's click, and no tool decides between a major, minor or patch version. The V1 design ties the version to the core ↔ agent contract, which commit messages do not reliably tell.
- It fails cleanly, since the tag comes last.
- It reuses the verification and publishing of `main`, with other parameters.

## Rejected alternatives

- **B. The owner pushes the tag** (`git tag v0.2.0 && git push origin v0.2.0`), and the tag triggers the release after checking that it matches the `package.json` files.
  - Simplest.
  - Rejected because if publishing fails, the tag already exists while nothing was released: it has to be deleted by hand before trying again.
- **C. release-please.** A tool reads the commit messages on `main` (`feat: …`, `fix: …`) and keeps a pull request open that bumps the version and writes a CHANGELOG. Merging it creates the tag and the release.
  - Rejected because the tool, not the owner, decides the kind of version from the commit messages, while the V1 design ties it to the contract version.
  - It also adds one more tool.

## What changes in the CI when this is built

Today the CI is a single `.github/workflows/ci.yml`. The release needs the same verification and publishing, so the CI is split into reusable workflows (`workflow_call`):

| File          | Triggered by                                                 | Does                                                                                                                                                                  |
| ------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `verify.yml`  | the others                                                   | the three verification jobs                                                                                                                                           |
| `publish.yml` | the others                                                   | images and npm; inputs: the image tag, the npm version and the npm dist-tag                                                                                           |
| `ci.yml`      | pull requests, push to main, every day, manual run on `main` | `verify`; then, every day or by hand only, and if the commit is not published yet, `publish` with `main-<date>-<sha>`, `<version>-main-<sha>` and the dist-tag `main` |
| `release.yml` | manual run on `main`                                         | the checks of step 2, `verify`, `publish` with `X.Y.Z` and the dist-tag `latest`, then the tag and the GitHub release                                                 |

Permissions:

- every job keeps a read-only token by default;
- the publishing job may write packages (`packages: write`);
- only the job that creates the tag and the release may write the repository (`contents: write`).

## Prerequisites the owner handles

- While the repository is private, the images on ghcr.io and the npm packages are private too.
- The license is chosen: Apache-2.0 (user's decision of 2026-12-22).

## Left to the builder

- **How the notes are generated:** GitHub's automatic release notes, or a template.
- **Additional image tags,** such as `X.Y` for a minor line. They are not decided; by default only `X.Y.Z` is published.
