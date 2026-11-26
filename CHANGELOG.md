# Changelog

All notable changes to this project are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.0] - 2026-11-26

The dashboard was built in ten phases, each one asked for by its owner, and then improved in smaller steps. This version holds all of it; the lines under Added follow the phases in order.

### Added

- 2026-11-12, phase 1, a live page instead of a daily report: `/dashboard` switches on a page served on this PC only, with one row per project from the plan, its step bar, open pull request, notes and warnings. GitHub is asked once a minute in one call, the PC's memory and CPU every 15 seconds, and the managing session can post a status line or a note.
- 2026-11-12, phase 2, decide and merge on the page: the owner answers decision cards on the page, and the answer reaches the session first. A Merge button always asks first and merges only the commit the page showed. Alerts tell of a new decision and of a pull request that is ready.
- 2026-11-13, phase 3, order and wake-ups: projects are ordered by the work left, with Auto, Do first and Hold on each card. Merge waits for a four-part ready check (checks, review, privacy, changelog) of the exact commit. Sessions are woken when checks finish and after 20 and 60 minutes of silence, and questions come one at a time with the recommended answer first.
- 2026-11-14, phase 4, a window per project: a click on a project opens its questions, ready lines, a look into each pull request, its plan, a summary and its full history. Hand work comes as steps with Done, Skip, Copy, Run and "Did not work". The owner can send a project a feature request or a message, add a project, and merge any of its open pull requests.
- 2026-11-14, phase 5, ideas and cost: after a merge a project can offer up to three ideas, each with "Take it" and "Not now", and proposals for the setup stand on the board. A "Tokens this week" tile shows what the work costs, and each project's window shows its week and the week before.
- 2026-11-14, phase 6, the design pass: readable buttons in light and dark, nothing clickable under 24 px (44 px on touch), "Needs you" on a phone's first screen, a visible keyboard focus, and one set of corners and spacing.
- 2026-11-20, phase 7, page features and the Ledger look: keys 1 to 4 and Enter answer a question. "Hold" and "Hold all" stop sessions and keep them stopped across a restart, and "Your answers" lists every decision with a search. A drafted release can be published from the page once its checks passed, each card says what its session is doing, and the page takes the Ledger look the owner chose, with a phone layout.
- 2026-11-23, phase 8, a clearer page: badges follow from facts (Your turn, On hold, Waiting for its run, Working, Idle, Problem), "Needs you" is one ranked list, and checks that GitHub never started read "not started". The foot of the page says how the last alert went and can send a test alert, and each project is a row of two lines.
- 2026-11-24, phase 9, fewer needless wake-ups: "not started" is told once per pull request, no silence alarm comes while a session still uses tokens, and a pull request can be marked as waiting for something. The usage tiles name each limit and when it resets.
- 2026-11-25, phase 10, the project window at a glance: a head of two lines, then four views (Now, Plan, History, Requests) with arrow keys and the last view remembered. "Now" shows only what is open, and every view has an empty, loading and failed state.
- The text under a question is drawn as Markdown, and a step of hand work can ask for an answer.
- New badges "Waits", "Checks run", "Plan complete" and "Plan verified", with a final check that ends each plan.
- The mod in its own repository, with its tests, made-up test data and the shared repository standard 1.2.0.

### Changed

- Every alert goes out as a push first; the desktop banner comes too when the push reached only the phone, and the app's answer is shown.
- The answer box keeps line breaks, grows with the text and takes 4,000 characters.
- Publish also works for a drafted release whose tag is made on publish.

### Fixed

- Two sessions could both host the dashboard; now `/dashboard` takes it over and the other one stops.
- A Merge click could merge a commit pushed after the confirm box opened; a click now carries the commit the page showed.
- A helper that stopped left the page down; it is now started again within a minute.
- Answers could be lost when several messages reached the session at once; a click is now saved at once.
- A ready alert of a project with a long name was not shown.

[Unreleased]: https://github.com/Ochsyp/orchestrator-dashboard/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/Ochsyp/orchestrator-dashboard/releases/tag/v1.0.0
