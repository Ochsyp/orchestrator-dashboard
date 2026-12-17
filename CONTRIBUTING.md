# Contributing

This repository holds the dashboard mod for the Claude desktop app.

<!-- standard:begin workflow -->
## Workflow

Every change reaches `main` through a pull request that the maintainer reviews and merges. This
holds for the maintainer too.

1. Branch from an up-to-date `main`: `phase/<n>-<slug>` for a phase of the plan, or `fix/`,
   `feat/`, `docs/` or `chore/` plus a short slug.
2. Write commit messages and the pull request title as Conventional Commits (`feat:`, `fix:`,
   `docs:`, `chore:`, `ci:`, `test:`, `refactor:`).
3. Add a line under `## [Unreleased]` in `CHANGELOG.md`. Three kinds of pull request add none
   there:

   | Pull request | Where its change is listed |
   |---|---|
   | a release, `chore/release-X.Y.Z` | it moves the lines into the new version |
   | the fix of a draft release, `fix/release-X.Y.Z-<slug>` | its line goes into that version's section |
   | a Dependabot update | the next release pull request sums it up |

4. Run the checks in Checks below, and fix what they find.
5. Push the branch and open a pull request against `main`. Before every `gh pr create` and
   `gh pr edit`, run `.github/standard/bin/pr-text` on the title and the body. It refuses
   denylist terms and rule pack hits, and never prints them.
6. Start the next phase only after the pull request is merged.

One pull request holds one change.

The maintainer works on this repository only on a machine with the maintainer's git
configuration, never in a hosted environment such as a codespace or a cloud workspace. Guard rails
below says what that configuration does, and what any other clone of this repository needs, such
as one made from a local path.

An outside contributor's pull request is reviewed in the browser and through CI. Hooks run from
the checked-out tree with the maintainer's credentials, even during a fetch, so:

- never check out a fork's pull request branch in a clone with the hooks on;
- clone a fork only with `git clone <fork URL>` or `gh repo clone <fork> <folder> --no-upstream`,
  into a scratch folder, and never add a remote for this repository there.
<!-- standard:end workflow -->

<!-- standard:begin guard-rails -->
## Guard rails

GitHub's ruleset on `main` blocks direct pushes, force pushes and its deletion, and the merge
of a pull request whose `all-passed` or `scan` check failed.

The hooks in `.githooks/` guard every commit and push. They refuse:

- **`pre-commit`**, and `pre-merge-commit` for a merge:
  - a commit while `main` or `master` is checked out;
  - a changed copy of the standard, or a staged file above `MAX_BLOB_KB`;
  - staged content, path names, author or committer that hold a denylist term or a rule pack hit.
- **`commit-msg`:** such a term or hit in the message.
- **`pre-push`:**
  - a push to `main` or `master`;
  - every tag push except a `v*` tag under `RELEASE_KIND=legacy`;
  - a branch or tag name with a term or hit;
  - a term or hit in what the pushed commits bring in, which covers rebase, cherry-pick and `am`
    too;
  - a line that the branch adds to `CHANGELOG.md` in a form CI would refuse. A branch without its
    line still goes through, and CI asks for it;
  - under `DOC_CHECK=fail`, a `doc-check` finding that the pushed branch brings;
  - what this repository's own `ci/pre-push` refuses, where there is one.

Two sources say what is private:

- **The denylists** hold names that must never be committed. They never leave the maintainer's
  machine.
- **The rule packs** in `.githooks/rules/` hold patterns: private addresses, local host names,
  MAC addresses, home paths and e-mail addresses. Disk and VM identifiers count where the config
  turns on their packs.

A refusal names the file, the line and the kind of finding, never the value.

The maintainer's git configuration turns the hooks on and loads the denylists for every clone of
this repository's GitHub URL. In any other clone of this repository, such as one made from a
local path, the hooks are off. Turn them on once, right after cloning:

```sh
git config core.hooksPath .githooks
```

Without the maintainer's configuration they may find no denylist; then they say so and run only
the rule packs. Never use `--no-verify`.
<!-- standard:end guard-rails -->

<!-- standard:begin standard -->
## The repository standard

Some files here are copies from repo-standard, the standard that these repositories share:

- the files that `.github/standard/MANIFEST` lists;
- each block between `standard:begin` and `standard:end` markers, such as this one.

Never edit them here. A change to them takes this way:

```mermaid
flowchart LR
  A["Change merged<br>in repo-standard"] --> B["Release vX.Y.Z<br>published"]
  B --> C["Sync: a pull request<br>from chore/standard-X.Y.Z"]
  C --> D["CI checks the copies<br>against the MANIFEST"]
  D --> E["Maintainer reviews<br>and merges"]
```

1. The change is merged in repo-standard, which publishes it in a release `vX.Y.Z`.
2. The maintainer makes a branch `chore/standard-X.Y.Z` from an up-to-date `main`. A sync writes
   that release's copies and blocks into it, for one pull request.
3. CI fails when a copy or block differs from the MANIFEST, or changes on a branch other than
   `chore/standard-*`.
4. The maintainer reviews and merges the pull request.

Some changes need a branch of their own kind:

| A pull request that | comes from |
|---|---|
| switches `VISIBILITY` or `SEAL`, or moves off `RELEASE_KIND=legacy` | a `chore/standard-*` branch, since it changes blocks or copies |
| loosens a check by rule 10 in `.github/standard/README.md`, such as a switch to `RELEASE_KIND=legacy` | a `chore/privacy-*` branch, in a pull request of its own |

When a private repository goes public, it does so in this order:

1. A pull request sets `VISIBILITY=public`, and a sync writes the public block texts into it.
2. The maintainer switches the repository to public on GitHub, and turns on the security settings
   and the ruleset that those texts promise.
3. A new commit on that branch reruns its checks. A rerun from the Actions page keeps the old
   private flag.
4. That pull request merges before anything else. Until it does, `main` says private while GitHub
   says public, and both CI on `main` and the maintainer's audit fail.
<!-- standard:end standard -->

## Checks

Three test suites cover the mod:

| Suite | Runs with | Where it runs |
|---|---|---|
| The plugin tests | `claude plugin test .`, the Claude app's test runner | only on a PC with the app: GitHub's runners do not have it |
| The helper's tests, `server/*.test.mjs` | `node --test server/*.test.mjs` (`claude plugin test` does not run them) | here and in CI |
| The tests in `tests/` | `bats tests/` | here and in CI |

Where bats is missing, `PATH="$(.github/standard/bin/install-tools bats):$PATH"` installs it and
puts it on `PATH`.

Before every pull request, on a PC with the app, run all three suites and validate the mod from
the repository root:

```sh
ci/test-counts && claude plugin validate .
```

`ci/test-counts` runs the three suites one after the other, with `claude` from `CLAUDE_BIN` or else
from `PATH`. It fails when a test fails or is skipped. Its last three lines, its only output on
stdout, go into the pull request's text. When a review fix adds a commit, run it again and give
the lines for the final commit.

CI's `test` stage checks those lines with `ci/pr-counts`:

- each line is there once;
- no test failed;
- they name the pull request's latest commit.

So after a review fix: commit, run `ci/test-counts`, edit the text, then push. A push before the
edit gives one red run until the edit's run replaces it. A browser "Re-run" reads the old text, so
only an edit or a push clears a red check.

Once the pull request exists, `ci/test-counts --pr N`, with N its number, does the edit after a
green run. It checks the new text with `pr-text`. Then it writes the lines into the text with
`gh`, in place of the old lines or in a section of their own above the "Generated with" line. Then
push. It edits nothing and exits 3, saying why, when:

- the run had uncommitted changes;
- the pull request is not open, or not on the branch checked out here;
- the text gives a line twice, or only some of them;
- `gh` is missing or cannot read the pull request;
- `pr-text` refuses the new text.

Paste the printed lines by hand then.

CI's `test` stage is `ci/test`, the one stage in `CI_STAGES`. CI also runs the standard's checks,
the privacy rules and the secret scan. Run the standard's checks here too, so that a problem shows
before the push:

```sh
sh .github/standard/bin/standard-check --local
git tag -l 'v*' | sh .github/standard/bin/release-meta check --event pull_request
BASE=$(git rev-parse origin/main) HEAD_REF=$(git branch --show-current) AUTHOR=your-login \
  bash .github/standard/bin/changelog-entry
sh .githooks/privacy-scan --tracked
```

A pull request that changes a release file also gets the release dry run, which builds the
release twice and compares the builds. The release files are the `pull_request` paths of
`release.yml`:

- `VERSION`, `.gitattributes` and the config;
- a release hook in `ci/`;
- the standard's `release-*` tools;
- the `release` and `image` workflows.

The `release` workflow runs it on GitHub. Here it runs on any branch, into a folder that does not
exist yet:

```sh
bash .github/standard/bin/release-build --dry-run --out FOLDER
```

### The Migration entry

While a release waits to be published, the `test` stage also runs `ci/migration-check`. The app
reads these files only when it starts: `hooks/`, `server/` apart from `page.html`, `types/`,
`tsconfig.json`, and `.claude-plugin/` beyond the version. Test files do not count. The check
fails when:

- one of them changed since the last tag, and the release's Migration entry names no app restart;
- `server/page.html` changed, and the entry asks for no page reload;
- `server/page.html` did not change, and the entry asks for a page reload.

It reads only the words "restart" and "reload", each turned down by "no" right before it ("needs
no reload"). Write those words and no other wording for them. Run it before the release pull
request. It needs `jq` on `PATH`, and exits 2 without it:

```sh
ci/migration-check
```

Before `release-prepare`, let it print the Migration line the release needs, and put that line
under `### Migration` in `[Unreleased]`. It compares the newest tag with HEAD and says why on
stderr, so commit first. Add any sentence the script cannot know after the line:

```sh
ci/migration-check --suggest
```

## Test data

The tests use made-up values only: the user `alex`, paths in that user's Windows user folder,
and repository names such as `alpha`, `media-stack`, `shared-config` and `sample-app-runner`.

The privacy check uses the `base` rule pack. One exemption, decided by the maintainer, allows the
`home-path` kind for the user `alex` in `hooks/files.test.ts`, `hooks/register.test.ts` and
`server/usage.test.mjs` only. The line is in `.github/standard.conf`, and it holds for scans of
the history too, so no commit needs an accept record.

<!-- standard:begin releasing -->
## Releasing

GitHub Actions builds each release, and only the maintainer publishes it, in the browser.

```mermaid
flowchart TD
  A["Pull request chore/release-X.Y.Z<br>with release-prepare's changes"] --> B["Maintainer reviews<br>and squash-merges it"]
  B --> C["release workflow: checks, build,<br>draft release vX.Y.Z"]
  C --> D{"Is the draft right?"}
  D -->|no| E["Fix pull request<br>fix/release-X.Y.Z-slug, rerun"]
  E --> C
  D -->|yes| F["Maintainer publishes it;<br>GitHub creates the tag"]
  F --> G["verify job checks<br>the published release"]
```

1. On a branch `chore/release-X.Y.Z` from an up-to-date `main`, run
   `.github/standard/bin/release-prepare X.Y.Z`. It writes `VERSION`, the `VERSION_COPY` files
   and the `CHANGELOG.md` section with its links. It prints the pull request's body, which names
   the dependency updates since the last release. Commit, push and open the pull request with
   that body. CI checks the version, the date and the links.

   For a zip, tar or stack release, the dry run of the `release` workflow builds it twice and
   compares the builds. It runs on every pull request that touches the release files:
   `VERSION`, `.gitattributes`, the config, the `release` and `image` workflows,
   `.github/standard/bin/release-*`, the `lib.bash` and `conf` they use, or `ci/release-*`.
2. The maintainer reviews and squash-merges it. The push to `main` that changes `VERSION` runs
   the `release` workflow on that commit:
   - the checks of `ci`;
   - the build;
   - an attestation, in a public repository;
   - a draft release `vX.Y.Z` of that commit.
3. The maintainer checks the draft: notes, assets, target commit, image digest. For a zip, tar or
   stack release, `gh release download` puts the draft's assets into a folder `DIR`. Then
   `.github/standard/bin/release-build --compare DIR`, run at the target commit, compares them
   with a local build, file by file. Then the maintainer clicks **Publish release**, and GitHub
   creates the tag and the immutable release. The `verify` job then checks the published release,
   and the maintainer looks for it to pass.
4. To fix a draft, merge a pull request from `fix/release-X.Y.Z-<slug>`; its `CHANGELOG.md` line
   goes into `## [X.Y.Z]`. Then run the `release` workflow on `main` (Actions, release, Run
   workflow). Merge nothing else until the draft is published: CI says so on every pull request
   while a release waits.
5. Never delete a published release. Tick **Set as a pre-release** on a bad one instead, so that
   clients and updaters ignore it, and ship X.Y.Z+1. For a container image, the tick also moves
   `latest` back.

No one creates a release tag by hand, and no script or automation publishes a release, or edits
or deletes a published one.
<!-- standard:end releasing -->

## Release contract

Releases are of the `zip` kind from 1.0.2 on. v1.0.0 and v1.0.1 were made by hand under the
`legacy` kind, with no assets. A release `vX.Y.Z` holds two assets:

- `orchestrator-dashboard-X.Y.Z.zip`, with the folder `orchestrator-dashboard-X.Y.Z`. That folder
  holds:
  - the mod as the app loads it: `.claude-plugin`, `hooks`, `server`, `types` and `tsconfig.json`,
    as the release commit holds them;
  - `VERSION`, from 1.1.3 on;
  - `LICENSE`, from 1.2.2 on;
  - the release manifest `orchestrator-dashboard-release.json` (schema 1: name, version, tag and
    commit).
- `SHA256SUMS` over the archive.

`ci/release-build` packs the archive, and `ci/release-check` checks it:

- it holds nothing but the mod, `VERSION`, `LICENSE` and the manifest;
- the files the app and the helper start from are there;
- the version in `plugin.json` is the release's.

The standard's `release-build` runs both, adds `SHA256SUMS` and takes the notes from the
changelog. `.claude-plugin/plugin.json` is a `VERSION_COPY`, so `release-prepare` raises its
version with `VERSION`, and `standard-check` fails when the two differ.

The mod is installed from a published release only after `release-verify` confirms it, as the
README's Install says. The `verify` job of the `release` workflow runs the same check when the
release is published.
