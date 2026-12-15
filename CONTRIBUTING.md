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
   there: a release pull request (`chore/release-X.Y.Z`), which moves the lines into the new
   version; the fix of a draft release (`fix/release-X.Y.Z-<slug>`), whose line goes into that
   version's section; and a Dependabot pull request, whose updates the next release pull request
   sums up.
4. Run the checks in Checks below, and fix what they find.
5. Push the branch and open a pull request against `main`. Before every `gh pr create` and
   `gh pr edit`, run `.github/standard/bin/pr-text` on the title and the body: it refuses
   denylist terms and rule pack hits, and never prints them.
6. Start the next phase only after the pull request is merged.

One pull request holds one phase or one change.

Repository work happens only on a machine with the maintainer's git configuration, never in a
hosted environment such as a codespace or a cloud workspace. Guard rails below says what that
configuration does, and what any other clone of this repository, such as one made from a local
path, needs.

An outside contributor's pull request is reviewed in the browser and through CI. Hooks run from
the checked-out tree with the maintainer's credentials, even during a fetch, so:
- never check out a fork's pull request branch in a clone with the hooks on;
- clone a fork only with `git clone <fork URL>` or `gh repo clone <fork> <folder> --no-upstream`,
  into a scratch folder, and never add a remote for this repository there.
<!-- standard:end workflow -->

<!-- standard:begin guard-rails -->
## Guard rails

This repository is private, and its GitHub plan offers no rulesets: nothing on GitHub blocks a
direct push to `main` or the merge of a pull request whose checks failed. The hooks and the
maintainer's review are the guard. The maintainer's regular check with repo-standard's
`tools/status` reports any commit on `main` that did not come from a merged pull request.

The hooks in `.githooks/` guard every commit and push:
- `pre-commit` refuses a commit while `main` or `master` is checked out. It also refuses a changed
  copy of the standard, a staged file above `MAX_BLOB_KB`, and staged content, path names, author
  or committer that hold a denylist term or a rule pack hit. `pre-merge-commit` does the same for
  a merge.
- `commit-msg` refuses such a term or hit in the message.
- `pre-push` refuses a push to `main` or `master`, and a branch or tag name with a term or hit. It
  refuses every tag push except a `v*` tag under `RELEASE_KIND=legacy`. It also refuses a term or
  hit in what the pushed commits bring in, which covers rebase, cherry-pick and `am` too.

The denylists hold names that must never be committed and never leave the maintainer's machine.
The rule packs in `.githooks/rules/` hold the patterns: private addresses, local host names, MAC
addresses, home paths and e-mail addresses, and disk and VM identifiers where the config enables
them. A refusal names the file, the line and the kind of finding, never the value.

The maintainer's git configuration turns the hooks on and loads the denylists for every clone of
this repository's GitHub URL. In any other clone of this repository, such as one made from a local
path, the hooks are off: turn them on once, right after cloning, with
`git config core.hooksPath .githooks`. Without the maintainer's configuration they may find no
denylist there; then they say so and run only the rule packs. Never use `--no-verify`.
<!-- standard:end guard-rails -->

<!-- standard:begin standard -->
## The repository standard

Files listed in `.github/standard/MANIFEST` are copies of the repository standard, and so is each
block between `standard:begin` and `standard:end` markers. Never edit them here: change
repo-standard, release it, and sync with a `chore/standard-X.Y.Z` pull request. CI fails when a
copy or block differs, or changes on a branch other than `chore/standard-*`. A pull request that
switches `VISIBILITY` or `SEAL`, or moves off `RELEASE_KIND=legacy`, changes blocks or copies, so
it comes from a `chore/standard-*` branch too. A change that rule 10 in
`.github/standard/README.md` counts as loosening, such as a switch to `RELEASE_KIND=legacy`, comes
in a `chore/privacy-*` pull request of its own.

When a private repository goes public, it does so in this order. A pull request sets
`VISIBILITY=public`, and `tools/sync` writes the public block texts into it. The maintainer
switches the repository to public on GitHub and turns on the security settings and the ruleset
those texts promise. A new commit on that branch reruns its checks; a rerun from the Actions page
keeps the old private flag. Then that pull request merges before anything else: until it does,
`main` says private while GitHub says public, and CI on `main` and `tools/status` fail.
<!-- standard:end standard -->

## Checks

No CI job runs the plugin tests (`claude plugin test .`): they need the Claude app's test runner,
which GitHub's runners do not have. The helper's tests (`server/*.test.mjs`) run with Node;
`claude plugin test` does not run them. The tests in `tests/` run with bats; where it is
missing, `PATH="$(.github/standard/bin/install-tools bats):$PATH"` installs it and puts it on
`PATH`. Before every pull request, on a PC with the app, run all three suites and validate the
mod from the repository root:

```sh
ci/test-counts
claude plugin validate .
```

`ci/test-counts` runs `claude plugin test .`, `node --test server/*.test.mjs` and `bats tests/`
one after the other, with `claude` from `CLAUDE_BIN` or else from `PATH`. It fails when a test
fails or is skipped. Paste its last three lines, its only output on stdout, into the pull
request's text. When a review fix adds a commit, run it again and give the lines for the final
commit. CI's `test` stage checks the lines with `ci/pr-counts`: each is there once, no test
failed, and they name the pull request's latest commit. So after a review fix: commit, run
`ci/test-counts`, edit the text, then push. A push before the edit gives one red run until the
edit's run replaces it. A browser "Re-run" reads the old text, so only an edit or a push clears
a red check.

Once the pull request exists, `ci/test-counts --pr N`, with N its number, does the edit: after a
green run it checks the new text with `pr-text` and writes the lines into it with `gh`, in place
of the old lines or in a section of their own above the "Generated with" line. Then push. It
edits nothing and exits 3, saying why, when the run had uncommitted changes, the pull request is
not open or not on the branch checked out here, the text gives a line twice or only some of them,
`gh` is missing or cannot read the pull request, or `pr-text` refuses the new text; paste the
printed lines by hand then.

CI's `test` stage (`ci/test`, the one stage in `CI_STAGES`) runs the helper's tests and the bats
tests again. CI also runs the standard's checks, the privacy rules and the secret scan; run the
standard's checks here too, so that a problem shows before the push:

```sh
sh .github/standard/bin/standard-check --local
git tag -l 'v*' | sh .github/standard/bin/release-meta check --event pull_request
BASE=$(git rev-parse origin/main) HEAD_REF=$(git branch --show-current) AUTHOR=your-login \
  bash .github/standard/bin/changelog-entry
sh .githooks/privacy-scan --tracked
```

A pull request that changes a release file also gets the release dry run, which builds the
release twice and compares the builds: `VERSION`, `.gitattributes`, the config, a release hook
in `ci/`, the standard's `release-*` tools or the `release` and `image` workflows (the
`pull_request` paths of `release.yml`). The `release` workflow runs it on GitHub; here it runs on
any branch, into a folder that does not exist yet:

```sh
bash .github/standard/bin/release-build --dry-run --out FOLDER
```

While a release waits to be published, the `test` stage also runs `ci/migration-check`. It
fails when the release's Migration entry names no app restart although a file the app reads at
its start changed since the last tag (`hooks/`, `server/` apart from `page.html`, `types/`,
`tsconfig.json`, `.claude-plugin/` beyond the version; test files aside), or when it asks for a
page reload without `server/page.html` having changed, or the other way round. It reads only the
words "restart" and "reload", each turned down by "no" right before it ("needs no reload"), so
write those words and no other wording for them. Run it before the release pull request:

```sh
ci/migration-check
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

1. `.github/standard/bin/release-prepare` writes the release pull request `chore/release-X.Y.Z`:
   `VERSION`, the `VERSION_COPY` files, and the `CHANGELOG.md` section with its links. Its body
   names the dependency updates since the last release. CI checks the version, the date and the
   links. For a zip, tar or stack release, the `release` workflow builds it twice and compares
   the builds.
2. The maintainer reviews and squash-merges it. The push to `main` that changes `VERSION` runs
   the `release` workflow: the checks of `ci` on that commit, the build, an attestation in the
   public repositories, and a draft release `vX.Y.Z` of that commit.
3. The maintainer checks the draft (notes, assets, target commit, image digest) and clicks
   **Publish release**. GitHub creates the tag and the immutable release. The `verify` job then
   checks the published release, and the maintainer looks for it to pass.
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
- `orchestrator-dashboard-X.Y.Z.zip`, with the folder `orchestrator-dashboard-X.Y.Z` that holds
  the mod as the app loads it (`.claude-plugin`, `hooks`, `server`, `types` and `tsconfig.json`,
  as the release commit holds them) and the release manifest
  `orchestrator-dashboard-release.json` (schema 1: name, version, tag and commit);
- `SHA256SUMS` over the archive.

`ci/release-build` packs the archive, and `ci/release-check` checks it: nothing but the mod and
the manifest, the files the app and the helper start from, and the version in `plugin.json`.
The standard's `release-build` runs both, adds `SHA256SUMS` and takes the notes from the
changelog. `.claude-plugin/plugin.json` is a `VERSION_COPY`, so `release-prepare` raises its
version with `VERSION`, and `standard-check` fails when the two differ.

The mod is installed from a published release only after `release-verify` confirms it, as the
README's Install says; the `verify` job of the `release` workflow runs the same check when the
release is published.
