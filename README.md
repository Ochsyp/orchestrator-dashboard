# dashboard

A mod for the Claude desktop app. It shows a set of repository projects on one
page: each project's state, its plan, its open pull requests and its checklists
of work done by hand. From the page you can answer open decisions, merge pull
requests and publish releases. It also shows the PC's memory and CPU load and
the plan usage.

The mod is made for Windows. The page is served on this PC only. The mod reads
the plan and the project notes from `.claude/orchestrator` in your user folder,
and uses the GitHub CLI (`gh`) for pull requests.

## Use

Type `/dashboard` in a session to switch the page on or off. `/dashboard status`
tells whether it runs.

## Install

There is no installer. Copy the folders `.claude-plugin`, `hooks`, `server` and
`types` and the file `tsconfig.json` into a `dashboard` folder in the app's mod
folder. The app loads it from there and writes `.claude-plugin/types/` itself.
`tsconfig.json` extends that generated folder, so type checking in an editor
works once the app has loaded the mod.

## Tests

The tests run with the app's own test runner, so they run on a PC with the app,
not on GitHub. From this folder:

```sh
claude plugin test .
claude plugin validate .
```

## Licence

MIT, see [LICENSE](LICENSE).
