# Security

One maintainer runs this repository. The mod runs inside the Claude desktop app, on the Windows
or Linux PC of whoever installs it, and serves its page to that PC alone.

<!-- standard:begin reporting -->
## Reporting a vulnerability

Report a vulnerability through GitHub's private vulnerability reporting: the **Security** tab,
then **Report a vulnerability**. Do not open a public issue.
<!-- standard:end reporting -->

## Trust model

The mod trusts:

- the app;
- the files in `.claude/orchestrator` in the user folder;
- the GitHub CLI (`gh`) with the user's own login.

It guards against other web pages reaching the dashboard:

- The helper serves the page on `127.0.0.1` only. It answers only requests whose host is
  `127.0.0.1` or `localhost` with its own port.
- Posting a board needs a token that only the mod gets.
- A click on the page needs a second token, which the page reads from the board. Other websites
  cannot read the board, so they cannot click.
- Both tokens are new at every start.
- The page runs under a content security policy that allows only its own inline code and requests
  back to the helper.

A merge is pinned to the commit the page showed, so GitHub refuses it if the branch moved since.

## Known exposure

Any program on the PC that runs the mod can reach the helper on `127.0.0.1`, whatever user
account it runs under. It can read the board, take the click token from it and send any click the page can send:

- a merge or a publish, which the mod then runs with the user's `gh` login;
- Run on a step, which makes the managing session type that step's stored command into the
  Terminal panel (the click names the step, never the command);
- Take it on an idea, which the managing session takes as the user's yes to carry it out;
- an answer, a step's answer or note, a message, a feature request or a new project, whose text
  the managing session gets as a prompt;
- a hold or a restart request, which stops or asks sessions to save.

Such a program can also:

- read the log of your answers (`GET /answers`), which asks for no token;
- on Windows, put one line of plain text on the clipboard (`POST /copy`, with the click token).

This is accepted because the mod is made for a PC that one person uses; on a PC that several
people use, do not run it.

## Network

- The helper's ports on `127.0.0.1` are 47821 for the installed mod and 47822 for a development
  copy.
- The mod talks to GitHub only through `gh`, for pull requests, checks, merges and releases.
- Alerts go out through the app's push notifications, so their text (a project's name and its
  question, for example) leaves the PC for the user's phone.
- It makes no other connections.

## Data that stays private

Everything the mod reads or writes in `.claude/orchestrator` ([README.md](README.md#dashboard)
lists it) stays there, on the PC. Two kinds of text leave it:

- the alert texts above;
- what the page hands to the managing session as a prompt, which goes wherever the app sends a
  session's prompts.

The repository holds only the code and made-up test data.

<!-- standard:begin automated-checks -->
## Automated checks

- **Secret scan.** The `secret-scan` workflow runs gitleaks and this repository's rule packs over
  the commits of each pull request and each push to `main`. It scans the whole history every
  Monday and when run by hand.
  - Gitleaks (MIT) is pinned by version and SHA-256, and always runs with its default rules.
  - Positive controls run first, so a scanner that finds nothing fails.
  - Findings are redacted.
  - GitHub's secret scanning and push protection are on as well.
  - GitHub turns the Monday run off after 60 days without activity in this repository; the
    maintainer's audit, below, reports it.
- **Hooks.** The hooks in `.githooks/` check every commit and push on the maintainer's machine.
  They check content, path names, messages, ref names and identities against the rule packs and
  a denylist that never leaves that machine.
- **Audit.** The maintainer regularly audits every repository of the standard on GitHub, and
  checks what reached it, pull request texts and release notes included.
- **CI and releases.** The `ci` workflow runs the tests and checks the standard's copies, the
  privacy rules over the tree, the version, the changelog and the pull request. The `release`
  workflow builds, attests and drafts each release, and verifies it once it is published.
- **Dependencies.** Dependabot watches the ecosystems in `.github/dependabot.yml`, with security
  updates on.

If a secret is ever committed, rotate it first, then remove it from the history.
<!-- standard:end automated-checks -->

### What runs here at present

Since 2026-12-01 GitHub runs this repository's jobs:

- The `ci`, `secret-scan` and `release` workflows run as described above, `release` for each
  release from 1.0.2 on.
- The `test` stage of `ci` (`ci/test`) runs the helper's tests, the bats tests in `tests/` and
  `ci/migration-check`.
- The mod's own tests need the Claude app, so they run only on the maintainer's PC
  ([CONTRIBUTING.md](https://github.com/Ochsyp/orchestrator-dashboard/blob/main/CONTRIBUTING.md#checks)).
- The `hooks-windows` job runs the hook and privacy-scan tests on Windows.
- Two findings of the secret scan in the history, a made-up test token, are accepted in
  `.gitleaksignore`.
- Dependabot only watches the versions of the GitHub Actions, with no pull requests
  (`open-pull-requests-limit: 0`). Its alerts and security updates are on, though the mod has no
  package dependencies for them to watch.

<!-- Under SEAL=yes the block sealed-releases follows here: tools/sync --init adds its markers,
and a repository that sets SEAL=yes later adds them here first. -->
