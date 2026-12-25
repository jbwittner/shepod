# Security policy

## Supported versions

Shepod has no numbered release yet. Only the latest commit of `main`, and the images and npm packages published from it, receive security fixes.

## Report a vulnerability

**Do not open a public issue.** Report it privately on GitHub: [report a vulnerability](https://github.com/jbwittner/shepod/security/advisories/new). Only you and the maintainer see the report until an advisory is published.

Please include:

- the image tag, package version or commit concerned;
- how Shepod is deployed: Docker Compose, your own image, a VM;
- the steps to reproduce, and what an attacker gains;
- logs if they help, **without any token or secret**. Shepod's logs contain none by design: one that does is a vulnerability in itself.

One person maintains this project in their free time, so no response time is guaranteed.

## What is expected behavior

An agent runs every command it wants in its container, and can read all the secrets of that container: the container is the only boundary. The [installation guide](docs/installation.md#what-an-agent-can-do) explains what that means and lists the known limits.

> [!CAUTION]
> **Shepod limits a leak, it does not prevent one.** The theft of an agent's own secrets by what runs in its container is a known limit, not a vulnerability. This includes a `.claude/settings.json`, in the conversation's folder, that sends the agent's Claude token elsewhere.

These, for example, are vulnerabilities:

- an agent obtains the secret of another agent, or one of the core's own secrets;
- someone without the front end's token reads or writes conversations;
- content written by an agent runs code in the user's browser;
- a token appears in a log, an error message or the database.
