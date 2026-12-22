---
name: commit-messages
description: Use when writing a Git commit message.
---

# Commit messages

Follow [Conventional Commits](https://www.conventionalcommits.org/): `<type>: <what changes for the user>`.

| Type       | For                                  |
| ---------- | ------------------------------------ |
| `feat`     | a new behavior                       |
| `fix`      | a behavior that was wrong            |
| `refactor` | same behavior, different code        |
| `docs`     | documentation only                   |
| `chore`    | dependencies, tooling, configuration |

- Imperative, lower case, no final period, 72 characters at most.
- One commit, one reason to change.
- Add a body only to say why, when the diff does not show it.

| Instead of      | Write                                           |
| --------------- | ----------------------------------------------- |
| `fix: bug`      | `fix: keep the draft when the connection drops` |
| `update parser` | `feat: accept dates without a time zone`        |
