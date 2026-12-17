# dashboard

A mod for the Claude desktop app. It shows a set of repository projects on one
page: each project's state, its plan, its open pull requests and its checklists
of work done by hand. It also shows the PC's memory and CPU load and the plan
usage. From the page you can answer decisions, merge and publish, and hand work
to the managing session (see Buttons below).

It is made for one way of working: one Claude Code session, the managing
session, steers one session per repository. It keeps the plan and the project
notes as files in `.claude/orchestrator` in your user folder. The mod reads
those files and writes the history, the answers, the requests, the checklists
and the usage counts there. Without that folder the page has nothing to show.

The page is served on `127.0.0.1` only, so only the PC it runs on can open it.

## Requirements

- Windows or Linux, with the Claude desktop app.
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
  note where the step asks for one. A list that must wait for another list
  shows greyed and without these buttons until that list is finished. The step
  card's Previous and Next change nothing: they show the other steps, the list
  before in a chain and the lists waiting behind, read-only.
- **Run** asks the managing session to type the step's stored command into the
  Terminal panel. A command that cannot be undone needs a second yes. While the
  command runs, the list is out of "Needs you". While a session fixes the step,
  Run is off. **Copy** puts a command meant for another machine on the
  clipboard.
- **Request restart** asks every working session to save before an app restart;
  **Cancel the request** takes that back. Neither restarts the app. The band
  reads "Safe to restart now" only when every working session has saved and a
  session list from after that shows none of them working again. A session
  seen at work after the request must save again.
- **New feature request**, **Message to this project** and **Add a project**
  hand a text to the managing session as a prompt.
- **Take it** tells the managing session to carry out an idea a project offered;
  **Not now** sets it aside.
- **Send a test alert** sends an alert to your phone, to see whether alerts arrive there.

## Install

There is no installer. The mod is the folders `.claude-plugin`, `hooks`, `server`
and `types` and the file `tsconfig.json`, in a `dashboard` folder in the app's
mod folder. The app loads it from there when it starts, so restart the app
after a copy. It writes `.claude-plugin/types/` itself; `tsconfig.json`
extends that generated folder, so type checking in an editor works once the
app has loaded the mod.

Install a published release, checked before it is copied. Each release from
1.0.2 on has the asset `orchestrator-dashboard-X.Y.Z.zip` and a
`SHA256SUMS` for it (1.0.0 and 1.0.1 have no assets, so install those from the
commit of their tag). `OWNER` stands for the repository's owner. In Git Bash on
Windows, or in a shell on Linux:

1. In a clone of this repository on an up-to-date `main` (its config and tools
   know the zip release), check the release, read-only. It must end with
   `vX.Y.Z is verified`: the release is published, immutable and drafted by
   GitHub Actions, the checksums match, and the archive's release manifest names
   the tag's commit.

   ```sh
   GITHUB_REPOSITORY=OWNER/orchestrator-dashboard GH_REPO=OWNER/orchestrator-dashboard \
     bash .github/standard/bin/release-verify --tag vX.Y.Z
   ```

2. Download it into a new, empty folder and check that copy: `sha256sum` must
   say `OK`, and `gh release verify-asset` must confirm the archive.

   ```sh
   gh release download vX.Y.Z --repo OWNER/orchestrator-dashboard --dir FOLDER
   (cd FOLDER && sha256sum --check --strict SHA256SUMS)
   gh release verify-asset vX.Y.Z FOLDER/orchestrator-dashboard-X.Y.Z.zip \
     --repo OWNER/orchestrator-dashboard
   ```

3. Unpack the archive. On Linux, with `unzip`:

   ```sh
   unzip -q FOLDER/orchestrator-dashboard-X.Y.Z.zip -d FOLDER
   ```

   On Windows, with Windows' own `tar.exe`, which every Windows 10 and 11 PC has
   and which reads zip archives. Git Bash's own `tar` does not, and Git for
   Windows has no `unzip`, so call it by its full path:

   ```sh
   "$SYSTEMROOT/System32/tar.exe" -xf FOLDER/orchestrator-dashboard-X.Y.Z.zip -C FOLDER
   ```

   Both put the folder `orchestrator-dashboard-X.Y.Z` into `FOLDER`. It holds
   the five parts of the mod, `VERSION` and `orchestrator-dashboard-release.json`,
   which names the version, the tag and the commit; `VERSION` and
   `.claude-plugin/plugin.json` name the same version. Releases up to 1.1.2
   have no `VERSION`.

4. In the installed `dashboard` folder, replace the folders `hooks`, `server` and
   `types` whole, so that no file a release removed stays behind, and copy
   `.claude-plugin/plugin.json` and `tsconfig.json` over the old ones. Leave
   `.claude-plugin/types/` to the app, and leave `VERSION` and the release
   manifest out.

## Tests

How to run the tests, and which of them CI runs:
[CONTRIBUTING.md, Checks](CONTRIBUTING.md#checks).

## Licence

MIT, see [LICENSE](LICENSE).
