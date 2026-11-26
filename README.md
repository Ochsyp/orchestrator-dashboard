# dashboard

A mod for the Claude desktop app. It shows a set of repository projects on one
page: each project's state, its plan, its open pull requests and its checklists
of work done by hand. It also shows the PC's memory and CPU load and the plan
usage. From the page you can answer decisions, merge and publish, and hand work
to the managing session (see Buttons below).

The page is served on this PC only. The mod reads the plan and the project
notes in `.claude/orchestrator` in your user folder, and writes the history, the
answers, the requests, the checklists and the usage counts there.

## Requirements

- Windows, with the Claude desktop app.
- Node.js, as `node` on the PATH: the page's helper and the usage counter run on it.
- The GitHub CLI (`gh`), logged in, for pull requests, checks, merges and releases.
- git, for the local branches of each project.

## Use

Type these in a session:

- `/dashboard` (or `/dashboard on`) switches the page on and prints its address.
- `/dashboard off` switches it off.
- `/dashboard status` tells what each project is doing and whether wake-ups are on.
- `/dashboard quiet` stops the dashboard from waking the session by itself, while
  the page is on.
- `/dashboard wake` turns those wake-ups on again.

## Buttons

Every button that changes something:

- **Answer** a decision. The answer goes to the managing session as a prompt.
- **Merge** an open pull request, after a confirm that names what the ready check
  found. The merge is pinned to the commit the page showed.
- **Publish** a drafted release, after a confirm.
- **Auto and Do first** on a card set a project's order. **Hold** holds the
  project and stops its working session; **Hold all** holds every session at
  once, or lets them run again.
- **Done, Skip and Did not work** on a step of hand work, with an answer or a
  note where the step asks for one. **Run** asks the managing session to type
  the step's stored command into the Terminal panel; a command that cannot be
  undone needs a second yes. **Copy** puts a command meant for another machine
  on the clipboard.
- **Request restart** asks every working session to save before an app restart;
  **Cancel the request** takes that back. Neither restarts the app.
- **New feature request**, **Message to this project** and **Add a project**
  hand a text to the managing session as a prompt.
- **Take it** tells the managing session to carry out an idea a project offered;
  **Not now** sets it aside.
- **Send a test alert** sends an alert, to see where alerts arrive.

## Install

There is no installer. Copy the folders `.claude-plugin`, `hooks`, `server` and
`types` and the file `tsconfig.json` into a `dashboard` folder in the app's mod
folder. The app loads it from there and writes `.claude-plugin/types/` itself.
`tsconfig.json` extends that generated folder, so type checking in an editor
works once the app has loaded the mod.

## Tests

The mod's tests run with the app's own test runner, so they run on a PC with the
app, not on GitHub. The helper's tests run with Node. From this folder:

```sh
claude plugin test .
claude plugin validate .
node --test server/
```

## Licence

MIT, see [LICENSE](LICENSE).
