# Changelog

All notable changes to this project are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.2.3] - 2026-12-26

Every merged pull request counts: a step reads as done however many pull requests came after it.

### Migration

- After installing, restart the Claude app: it reads the mod's folder only when it starts. The page
  itself did not change, so it needs no reload.
- Nothing in `.claude/orchestrator` changes. The first refresh reads the older pull requests by
  itself; there is nothing to set up.

### Changed

- Repository standard 2.2.2: the copies and blocks of this release.
- The README has a short layout, one line per folder.
- README, CONTRIBUTING and SECURITY say each thing once. They now agree on `ci/migration-check`:
  the `test` stage always runs it, and it checks only while a release waits.
- The minute's question to GitHub asks for the open and the merged pull requests, and no longer
  for those closed without a merge. Nothing used them, and the answer is a little faster.

### Fixed

- A step whose pull request was merged reads as done, however many pull requests came after it.
  - Before, the dashboard saw the newest hundred of each repository. It showed an older step as
    planned, with a warning.
  - It now reads the older merged ones once and keeps them in its own store. After that, the
    minute's question is one call, as before.
  - Where GitHub does not answer for the older ones, the page says so, keeps what it knew and asks
    again.
- An open pull request shows with its checks, however many newer ones there are.
- A step on a branch beyond the first hundred reads as in progress, no longer as planned.
- A list that GitHub leaves out of its answer counts as a failed read. Before, it read as an empty
  one, so merged steps could turn back to planned for a minute.

## [1.2.2] - 2026-12-17

Plainer documents with checked install steps, the fixes of a final check of the whole mod, and
less to maintain: no test counts in pull request texts, and Copy through the browser alone.

### Migration

- After installing, restart the Claude app: it reads the mod's folder only when it starts. Then
  reload the dashboard page in the browser, because the page itself changed.
- Nothing in `.claude/orchestrator` changes. The archive also holds `LICENSE` now; the install
  block copies the same five parts as before.

### Changed

- README, CONTRIBUTING and SECURITY are shorter and plainer. The README now says how to update and
  remove the mod, and what to do when something goes wrong.
- The install steps changed for anyone who followed the old README:
  - The app loads the mods in the folders that the setting `CLAUDE_CODE_PLUGIN_DIRS` names. The
    old words "the app's mod folder" named no fixed folder. Where the mod loads now, nothing
    changes.
  - `release-verify` runs with `--public`, which also checks GitHub's attestation of each asset.
  - The steps work for release 1.1.3 or later. Older releases lack `VERSION` in the archive and
    the attestation, so their check fails.
  - Steps 1 to 4 are one block, which stops at the first failed check.
- The release archive holds `LICENSE`. The install steps copy the same parts as before.

### Removed

- The test counts in pull request texts: `ci/test-counts`, `ci/pr-counts`, `ci/count-lines.bash`
  and their tests. `ci/test-local` runs the three suites here and fails when one fails; it counts
  and edits nothing.
- Copy through the helper with Windows' `clip.exe`, and the helper's `/copy`. Copy goes through
  the browser alone. When the browser refuses, the button says so and marks the command for
  Ctrl+C.

### Fixed

- A merge or a publish is refused when the PC's clock went back since the dashboard read GitHub.
  The age of that data is then unknown, and old data could pass as fresh.

## [1.2.1] - 2026-12-17

### Migration

- After installing, restart the Claude app: it reads the mod's folder only when it starts. Then
  reload the dashboard page in the browser, because the page itself changed.
- Nothing in `.claude/orchestrator` changes, and the managing session works as with 1.2.0.

### Added

- `ci/migration-check --suggest` prints the Migration line a release needs, in a wording the
  check accepts.

### Changed

- Repository standard 2.2.1: the copies and blocks of this release.

### Fixed

- A pull request whose checks GitHub never started is the user's turn, so its "Merge without
  checks" button is filled. "Needs you" no longer shows it twice, as a merge and as "Your turn".

## [1.2.0] - 2026-12-17

### Migration

- After installing, restart the Claude app and reload the dashboard page: the hooks and the page
  changed. Nothing in `.claude/orchestrator` changes, and no setting needs to be set again.
- Leave `VERSION` and the release manifest out of the installed folder, as README's install steps
  say.
- The managing session hands in the session list after the last "saved", and reports runs and
  fixes with `worked`, `fixing` and `fixed`.

### Added

- The managing session can mark the step in front of you as being fixed, with why. The list then
  leaves "Needs you" for a grey line with that reason, and its Run button is off. When the fix is
  in, the list is back and you get an alert.
- A run that the managing session reports as good closes its step, and the list goes on to the
  next step. A step that asks you for an answer still waits for it.

### Fixed

- "Needs you", the "Waiting on you" count and a card's "your turn" leave out a list while the
  managing session runs its step. A run not reported in ten minutes brings it back with an alert.
- The restart band said "Safe to restart now" while sessions worked. It now also reads the app's
  session list, and reads safe only with one from after the last save, at most five minutes old.
- A session seen at work after a restart request stays unsaved until it saves again.

## [1.1.3] - 2026-12-17

### Migration

- After installing, restart the Claude app: it reads the mod's folder only when it starts. The page
  itself did not change, so it needs no reload. Nothing in `.claude/orchestrator` changes, and no
  setting needs to be set again.
- The archive now also holds `VERSION`. Leave it out of the installed folder, as README's install
  steps say.

### Changed

- Repository standard 2.2.0: the copies and blocks of this release, with the public blocks, since
  the repository is public now.
- Each release archive holds `VERSION`, which names its version, as the standard asks of every zip
  release.
- README says which way of working the mod is made for, and SECURITY.md says how to report a
  problem through GitHub.

### Fixed

- "N steps left" counts every open step but the final check, also the steps that wait. A project
  whose open steps all wait says how many are left beside what it waits for ("1 step left, waits
  for ..."), not "nothing it can do now". The order of the projects still goes by the steps that
  can be worked on now.

## [1.1.2] - 2026-12-16

### Migration

- After installing, restart the Claude app: it reads the mod's folder only when it starts. The page
  itself did not change, so it needs no reload. Nothing in `.claude/orchestrator` changes, and no
  setting needs to be set again.

### Added

- `ci/test-counts --pr N` writes its three lines into pull request N's text after a green run,
  in place of the old lines or as a section of their own, so they need no paste by hand.
- CI checks the Migration entry of a release that waits to be published against what changed
  since the last tag (`ci/migration-check`): it must name an app restart when a file the app
  reads at its start changed, and ask for a page reload exactly when the page changed.

### Fixed

- A pull request in a repository where nothing runs checks can be ready to merge: its checks read
  "this repository has none", and with review, changelog and privacy in order it gets the Merge
  button, its row under "Needs you", the ready alert and the status "ready to merge". Nothing runs
  checks when the default branch has no GitHub workflow and its latest commit has no checks from
  another service. Where something does, where the pull request adds a workflow or goes into
  another branch, or where GitHub's answer is not known, a pull request without checks still reads
  "none ran" and is not ready.

## [1.1.1] - 2026-12-15

### Migration

- After installing, restart the Claude app: it reads the mod's folder only when it starts. The page
  itself did not change, so it needs no reload. Nothing in `.claude/orchestrator` changes, and no
  setting needs to be set again.

### Added

- CI checks that a pull request's text gives the three lines of `ci/test-counts` for its latest
  commit, each once and with no failed test (`ci/pr-counts`). Dependabot's are not checked.

### Changed

- Alerts go to the phone only: no alert shows a banner on this PC any more. A push the app does
  not confirm makes the page say that alerts are not reaching you, and why; a push the app skips
  while you are at it is said plainly, not as a warning. Send a test alert tests the push to the
  phone.

### Fixed

- A list whose list before it was finished while the dashboard was off now gets its history line
  and its "Your steps" alert once the dashboard has started and read the plan. It is saved as
  open, so a later start does not open it again.

## [1.1.0] - 2026-12-15

### Migration

- The page changed: reload it after the app restart.

### Added

- Hand lists in order. The steps tool posts a chain of lists (`chain` and `lists`, 2 to 8, also
  of different projects) or one list behind an open one (`after`). Only the first open list of
  a chain can be worked: the lists after it show greyed in their projects' windows, with what
  they wait for and their steps behind one click, read-only. A finished list opens the next one;
  `gate` makes the next one wait for the orchestrator's `go`, and so does a list closed before it
  was finished. The server refuses a click or a Run on a list that waits.
- "Needs you", the "Waiting on you" tile and the "Your turn" badge count only lists that can be
  worked. A project whose hand work only waits shows "Waits", and its card says what for. The
  queue tool names every chain that waits for the orchestrator.
- The "Your steps" alert goes out when a list can be worked: at the post, and when a later list
  opens, unless the user's own click opened it in the last two minutes.
- The step card shows a step's text once, in body type, with its line breaks, short lists,
  `code`, **bold** and links that open in a new tab (only http and https, also bare addresses).
  New step fields give a warning (`warn`), what the user should see (`expect`) and how long it
  takes (`takes`) places of their own. A command wraps at spaces and folds after 6 lines, with
  Copy for all of it.
- Previous and Next on the step card show the other steps of the list read-only, and at its last
  step "Next list" reads on into the list that waits behind it; ←, → and Escape do the same. Only
  the current step can be marked. They replace the "steps done" and "more steps" folds.
- At the first step of a list in a chain, Previous reads back into the list before it, with the
  answers given, read-only. For this the dashboard now stores the steps and answers of the newest
  finished or closed list of each chain, one per chain, until the chain has no open list left; a
  damaged one is dropped on restart without the rest. When the board is too large for the page,
  these kept lists are left out first, together with the texts of the pull requests.
- A chain that only the orchestrator can let go on (after a gate, after a list closed before it
  was finished, or after a list the dashboard no longer knows) shows as a grey line under the
  rows of "Needs you", such as "Server setup: list 3 waits for the orchestrator to check list 2".
  It is not counted and raises no alert. A click opens the project's window at the chain; the
  line goes once the orchestrator opens the next list or closes the chain.
- The steps tool reads back a chain (`id` such as `q1`) or one list (`id` such as `c3`) with
  `read`: each list's place, project, title and state, and for an open list and the newest ended
  list each step with its state, the user's answer, the "Did not work" text, the orchestrator's
  note and the last lines of a run. What the user or a run typed is quoted, so none of it can
  pass for a line of the dashboard's own; a text over 300 characters is cut, and `read` with
  `step` gives that step in full. For this the kept list of a chain also keeps the last 5 lines
  of each run. At a gate, the tool's answer and the queue say to read the chain back first.
- `ci/test-counts` runs the plugin, helper and release tests one after the other and ends with
  three lines for a pull request's text, such as "Plugin tests: 942 pass, 0 fail (commit
  abc1234; no CI job runs them)". It fails when a test fails or is skipped. CONTRIBUTING.md,
  Checks, asks for these lines in every pull request, again for the final commit.

### Changed

- "Needs you" and the project window's row name a list by its title and "step 2 of 4", without
  the step's text, which stands once, on the card.
- In a chain, an open list's title shows once in its row: the chain line marks it, and the step
  card's heading gives only its place ("List 2 of 3"). A step of another list, looked at with
  Previous or Next, still names that list.
- A Run click from a page that has not caught up (the list ended or waits, or the step is no
  longer the current one) is ignored without a problem line, like a late Done. A changed command,
  a command for another PC and one already running are still said.
- A step's text may have up to 1500 characters and 30 lines. A text, a note or a new field over
  its limit is refused with the limit named, where it was cut without a word before.
- A project whose next open step waits for a step of another project reads "Waits", also when
  later steps are left: steps go in order. Its card says "Waits for" and what, its plan facts say
  "the next waits for", the queue tool says `(blocked)`, and the project it waits for counts as
  holding it up in "Needs you". The next read after that step is merged takes the wait away. A
  project with an open pull request of its own goes by its pull request instead (a version bump
  by Dependabot does not count), and a wait for a project not read yet still only "may" hold.
- README names Linux next to Windows, and its install steps unpack the release with `unzip` on
  Linux.

### Fixed

- The dashboard starts on Linux and macOS: where Windows names no user folder (`USERPROFILE`),
  it takes the one `HOME` names. Where both are set, `USERPROFILE` still wins.
- The plugin tests pass on Linux too. Their made-up user folder is a Windows drive path, which
  Linux does not take for an absolute one; the tests' file system now finds the files below it
  there as well. On Windows nothing changes.
- A checklist kept with `saveAs` keeps the step field `where`, so a command for another machine
  posted again from the saved list gets no Run button.
- After the last Done of a list in a chain whose row was open, the next list's row opens by itself
  and takes the focus. When the next list is of another project, the window says so in one line,
  such as "Next: Media paths (beta) is open now", with a button that opens that project's window.
  After the last Done of a chain's last list, the window says "Server setup: all 3 lists done"
  until it closes.
- After a click on Done or Skip, the keyboard stays in the step's row, on the card's step line,
  where it fell out of the window before.
- On a step of another list (the one before, or one that waits behind), the step card's band
  names the list in front: "Back to Folders, step 1" and "Step 1 of Folders is the current step
  now".
- The line a screen reader reads out for the step card is cleared when the step in front moves on
  and when the window closes, so the same words said again are read out again.
- A card whose GitHub reads keep failing says "GitHub did not answer" also while its plan or its
  hand work waits; the wait no longer takes that line's place.

## [1.0.3] - 2026-12-08

### Migration

- After installing, restart the Claude app: it reads the mod's folder only when it starts. The page
  itself did not change, so it needs no reload. Nothing in `.claude/orchestrator` changes, and no
  setting needs to be set again.

### Changed

- Six sessions may work at once, and a seventh while the PC has been calm (every reading of the
  last five minutes under 60% CPU, with 3 GB free); it was three and a fourth. No new session
  starts at 85% CPU, as before.
- The "Released" tile keeps its count but names only the release published last, with its project
  and how long ago, for example "newest: alpha v1.2.0, 2 d ago", so it stays one line. A drafted
  release does not count. Each card and project window still names its own release.
- The repository follows version 1.5.0 of its shared rules (the repository standard). Its
  Dependabot settings no longer promise that an update waits at least 7 days; this repository
  never set such a wait.
- README, CONTRIBUTING and SECURITY say each thing once: the tests and their commands stand in
  CONTRIBUTING only, and SECURITY and the release contract no longer retell what another section
  says. No fact was dropped.

### Fixed

- The release check and its tests read the archive with Python's `zipfile` instead of `unzip`,
  which Git for Windows no longer has, so they run on the maintainer's PC and on GitHub alike.
  The README's install step 3 unpacks the archive with Windows' own `tar.exe`.

## [1.0.2] - 2026-12-04

### Migration

- After installing, restart the Claude app: it reads the mod's folder only when it starts. Then
  reload the dashboard page in the browser, because the page itself changed. Nothing in
  `.claude/orchestrator` changes, and no setting needs to be set again.
- From this release on, install from the published release, checked first as the README's Install
  says, instead of copying from `main`.

### Changed

- The repository follows version 1.4.0 of its shared rules (the repository standard). SECURITY says
  that Dependabot's alerts and security updates are now on.
- Releases are built and checked by GitHub Actions instead of made by hand. Each release is a
  drafted `orchestrator-dashboard-X.Y.Z.zip` with its `SHA256SUMS`, which the maintainer
  publishes and a job then verifies. The archive holds the mod as the app loads it, and the
  README says how to check a release before installing it. The mod's own version number (in
  `plugin.json`) now always matches the release.
- CI runs the helper's tests and the release hooks' tests on GitHub, in a `test` stage. The docs
  say what runs where now that GitHub runs this repository's jobs again, and the README says to
  restart the app after copying the mod.

### Fixed

- A card that waits says "Waits" until something really changes. A project reported as waiting
  (for a date, a decision or another project's release) no longer falls back to "Idle" after six
  hours; a newer report or a finished step ends the wait. A pull request that waits for a check
  says "Waits" too, instead of "Idle". The queue tool says the same as the card.
- A card no longer turns to "Problem" because GitHub did not answer. It keeps its last good state,
  and the page's foot says how old that is. From the third missed read in a row the card says
  "GitHub did not answer", which is no problem and wakes or alerts nobody. After a start, until
  GitHub has answered once, it says "not read yet" instead of wrong step counts, on the page and in
  the queue tool. Merge and Publish still refuse while the last read failed.
- The read of GitHub asks for checks of open pull requests only and takes less than half as long,
  so fewer reads fail.
- Checks that GitHub never started no longer read as failed when an edit of the pull request made
  a newer run replace the first one: the jobs cancelled with the replaced run do not count.
- "Merging…" on the page ends only on a note about this very click, or after two minutes, as
  "Publishing…" does. Before, a note left on the card by an earlier try could end it while the
  merge still ran, and a merge click lost on the way left the button "Merging…" for good.
- A merge or publish refused because the GitHub data was more than two minutes old no longer
  stays on the card: the next good read takes the line away, as it does for a missed read.
- A "Ready to merge" alert is raised even when the dashboard cannot store that it was raised.

### Security

- The secret scan of the whole history accepts two findings, each for its one commit and line: a
  made-up test token (the hex digits in order, twice) that came in with the import. No real key or
  token was ever in the repository.

## [1.0.1] - 2026-11-26

### Changed

- The README lists the commands, every button that changes something and what the mod needs to
  run. SECURITY names Run and the prompt texts in the known exposure, says that alerts leave the PC
  as push notifications, and says what runs on GitHub at present. CONTRIBUTING runs the helper's
  tests with `node --test server/` and describes releases by hand.
- The hooks share one small module for the object check, the write queue and the answer limits, and
  a test checks that the page takes the same limits. Unused code, a doubled line and the manifest's
  `types` entry are gone.
- The history scan needs no accept record any more: the test-file exemption covers the commit that
  brought the made-up paths in. Examples of another machine say "on the server".

### Fixed

- No other website can show the page in a frame and trick a click on it: the page sends
  `frame-ancestors 'none'` and `X-Frame-Options: DENY`.
- A request that fails inside the helper gets an error answer instead of ending the helper, and the
  tokens are compared in constant time.
- A long answer to a step with box drawing, check marks or escape codes is no longer refused as too
  large: the helper takes a click of up to 32,000 bytes.
- The 1.0.0 notes said Merge waits for a four-part ready check. It does not wait: the button reads
  Merge when the check holds, and Merge anyway or Merge without checks otherwise.
- The 1.0.0 notes named the badge "Waiting for its run"; it reads "Working, own run". Only a step's
  answer box takes 4,000 characters; a decision's takes 2,000.
- A dashboard tool call or command that fails inside gets a plain refusal, which says to look before
  calling again, instead of the app's own error.
- Without a user folder (`USERPROFILE` empty) the dashboard does not start and says why, instead of
  looking for its files at the top of the drive.
- When the page file cannot be read, the browser shows "The dashboard page could not be read. Reload
  in a moment." instead of a blank error.
- Checks count as finished, and as passed, only once every GitHub Actions run of the commit has
  ended. Before, the wake-up, the ready line and Publish could read green while jobs that wait for
  other jobs had not started yet.

## [1.0.0] - 2026-11-26

The dashboard was built in ten phases, each one asked for by its owner, and then improved in smaller
steps. This version holds all of it; the lines under Added follow the phases in order.

### Added

- 2026-11-12: a live page instead of a daily report. `/dashboard` switches on a page served on this
  PC only, with one row per project from the plan, its step bar, open pull request, notes and
  warnings. GitHub is asked once a minute in one call, memory and CPU every 15 seconds, and the
  managing session can post a status line or a note. (phase 1)
- 2026-11-12: decide and merge on the page. The owner answers decision cards on the page, and the
  answer reaches the session first. A Merge button always asks first and merges the commit it last
  saw, never a fork's or one from stale data. Alerts tell of a new decision and of a pull request
  that is ready. (phase 2)
- 2026-11-13: order and wake-ups. Projects are ordered by the work left, with Auto, Do first and
  Hold on each card. Merge waits for a four-part ready check (checks, review, privacy, changelog) of
  the exact commit. Sessions are woken when checks finish and after 20 and 60 minutes of silence,
  and questions come one at a time with the recommended answer first. (phase 3)
- 2026-11-14: a window per project. A click on a project opens its questions, ready lines, a look
  into each pull request, its plan, a summary and its full history. Hand work comes as steps with
  Done, Skip, Copy, Run and "Did not work". The owner can send a project a feature request or a
  message, add a project, and merge any of its open pull requests. (phase 4)
- 2026-11-14: ideas and cost. After a merge a project can offer up to three ideas, each with "Take
  it" and "Not now", and proposals for the setup stand on the board. A "Tokens this week" tile shows
  what the work costs, and each project's window shows its week and the week before. (phase 5)
- 2026-11-14: the design pass. Readable buttons in light and dark, nothing clickable under 24 px (44
  px on touch), "Needs you" on a phone's first screen, a visible keyboard focus, and one set of
  corners and spacing. (phase 6)
- 2026-11-20: page features and the Ledger look. Keys 1 to 4 and Enter answer a question. "Hold" and
  "Hold all" stop sessions and keep them stopped across a restart, and "Your answers" lists every
  decision with a search. A drafted release can be published from the page once its checks passed,
  each card says what its session is doing, and the page takes the Ledger look the owner chose, with
  a phone layout. (phase 7)
- 2026-11-23: a clearer page. Badges follow from facts (Your turn, On hold, Waiting for its run,
  Working, Idle, Problem), "Needs you" is one ranked list, and checks that GitHub never started read
  "not started". The foot of the page says how the last alert went and can send a test alert, and
  each project is a row of two lines. (phase 8)
- 2026-11-24: fewer needless wake-ups. "Not started" is told once per pull request, no silence alarm
  comes while a session still uses tokens, and a pull request can be marked as waiting for
  something. The usage tiles name each limit and when it resets. (phase 9)
- 2026-11-25: the project window at a glance. A head of two lines, then four views (Now, Plan,
  History, Requests) with arrow keys and the last view remembered. "Now" shows only what is open,
  and every view has an empty, loading and failed state. (phase 10)
- The text under a question is drawn as Markdown, and a step of hand work can ask for an answer.
- New badges "Waits", "Checks run", "Plan complete" and "Plan verified", with a final check that
  ends each plan.
- The mod in its own repository, with its tests, made-up test data and the shared repository
  standard 1.2.0. Its privacy check allows the made-up test user's home paths in three test files
  only.

### Changed

- Every alert goes out as a push first; the desktop banner comes too when the push reached only the
  phone, and the app's answer is shown.
- The answer box keeps line breaks, grows with the text and takes 4,000 characters.
- Publish also works for a drafted release whose tag is made on publish.

### Fixed

- Two sessions could both host the dashboard; now `/dashboard` takes it over and the other one
  stops.
- A Merge click could merge a commit pushed after the confirm box opened; a click now carries the
  commit the page showed.
- A helper that stopped left the page down; it is now started again within a minute.
- Answers could be lost when several messages reached the session at once; a click is now saved at
  once.
- A ready alert of a project with a long name was not shown.

[Unreleased]: https://github.com/Ochsyp/orchestrator-dashboard/compare/v1.2.3...HEAD
[1.2.3]: https://github.com/Ochsyp/orchestrator-dashboard/compare/v1.2.2...v1.2.3
[1.2.2]: https://github.com/Ochsyp/orchestrator-dashboard/compare/v1.2.1...v1.2.2
[1.2.1]: https://github.com/Ochsyp/orchestrator-dashboard/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/Ochsyp/orchestrator-dashboard/compare/v1.1.3...v1.2.0
[1.1.3]: https://github.com/Ochsyp/orchestrator-dashboard/compare/v1.1.2...v1.1.3
[1.1.2]: https://github.com/Ochsyp/orchestrator-dashboard/compare/v1.1.1...v1.1.2
[1.1.1]: https://github.com/Ochsyp/orchestrator-dashboard/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/Ochsyp/orchestrator-dashboard/compare/v1.0.3...v1.1.0
[1.0.3]: https://github.com/Ochsyp/orchestrator-dashboard/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/Ochsyp/orchestrator-dashboard/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/Ochsyp/orchestrator-dashboard/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/Ochsyp/orchestrator-dashboard/releases/tag/v1.0.0
