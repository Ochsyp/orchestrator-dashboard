# Security

One maintainer runs this repository. The mod runs inside the Claude desktop app on the
maintainer's Windows PC.

<!-- standard:begin reporting -->
## Reporting a vulnerability

This repository is private, and GitHub offers private vulnerability reporting only for public
repositories. Report a problem to the maintainer directly.
<!-- standard:end reporting -->

## Trust model

The mod trusts the app, the files in `.claude/orchestrator` in the user folder, and the GitHub
CLI (`gh`) with the user's own login. It guards against other web pages reaching the dashboard:
- the helper serves the page on `127.0.0.1` only and answers only requests whose host is
  `127.0.0.1` or `localhost` with its own port;
- posting a board needs a token that only the mod gets, and a click on the page needs a second
  token that the page reads from the board; other websites cannot read the board, so they cannot
  click; both tokens are new at every start;
- the page runs under a content security policy that allows only its own inline code and
  requests back to the helper.

A merge is pinned to the commit the page showed, so GitHub refuses it if the branch moved since.

## Known exposure

Any program on this PC can reach the helper on `127.0.0.1`, whatever user account it runs under.
It can read the board, take the click token from it and send any click the page can send:
- a merge or a publish, which the mod then runs with the user's `gh` login;
- Run on a step, which makes the managing session type that step's stored command into the
  Terminal panel (the click names the step, never the command);
- Take it on an idea, which the managing session takes as the user's yes to carry it out;
- an answer, a step's answer or note, a message, a feature request or a new project, whose text
  the managing session gets as a prompt;
- a hold or a restart request, which stops or asks sessions to save.

This is accepted because the mod is made for a PC that one person uses; on a PC that several
people use, do not run it.

## Network

- The helper listens on `127.0.0.1`, port 47821 for the installed mod and 47822 for a
  development copy.
- The mod talks to GitHub only through `gh`, for pull requests, checks, merges and releases.
- Alerts go out through the app's push notifications, so their text (a project's name and its
  question, for example) leaves the PC for the user's phone.
- It makes no other connections.

## Data that stays private

The plan, the project notes, the history, the answers, the requests, the checklists and the usage
counts stay in `.claude/orchestrator` on the PC. Two kinds of text leave it: the alert texts above,
and what the page hands to the managing session as a prompt, which goes wherever the app sends a
session's prompts. The repository holds only the code and made-up test data. The hooks check
every change for private data.

<!-- standard:begin automated-checks -->
## Automated checks

- **Secret scan.** GitHub offers no secret scanning for this private repository, so the
  `secret-scan` workflow is its only server-side secret scanner. It runs gitleaks (MIT, pinned by
  version and SHA-256, always with its default rules) and this repository's rule packs. It scans
  the commits of each pull request and each push to `main`, and the whole history every Monday
  and when run by hand. Positive controls run first, so a scanner that finds nothing fails.
  Findings are redacted.
- **Hooks.** The hooks in `.githooks/` check every commit and push on the maintainer's machine:
  content, path names, messages, ref names and identities, against the rule packs and a denylist
  that never leaves that machine. The maintainer also checks regularly, with repo-standard's
  `tools/status`, what reached GitHub, pull request texts and release notes included.
- **CI and releases.** The `ci` workflow checks the standard's copies, the privacy rules over the
  tree, the version, the changelog and the pull request, and runs the tests. The `release`
  workflow builds and drafts each release, and verifies it once it is published.
- **Dependencies.** Dependabot watches the ecosystems in `.github/dependabot.yml`, with security
  updates on.

If a secret is ever committed, rotate it first, then remove it from the history.
<!-- standard:end automated-checks -->

### What runs here at present

Since 2026-12-01 GitHub runs this repository's jobs. The `ci` workflow runs the standard's checks
and the `test` stage (`ci/test`): the helper's tests and the release hooks' tests. The mod's own
tests need the Claude app, so they run only on the maintainer's PC
([CONTRIBUTING.md](CONTRIBUTING.md#checks)). The `hooks-windows` job runs only in public
repositories, so not here. The `secret-scan` workflow runs as described above; two findings in the
history, a made-up test token, are accepted in `.gitleaksignore`. The `release` workflow builds,
drafts and verifies each release of the `zip` kind from 1.0.2 on. Dependabot only watches the
versions of the GitHub Actions, with no pull requests (`open-pull-requests-limit: 0`); its alerts
and security updates are on, though the mod has no package dependencies for them to watch.

<!-- Under SEAL=yes the block sealed-releases follows here: tools/sync --init adds its markers,
and a repository that sets SEAL=yes later adds them here first. -->
