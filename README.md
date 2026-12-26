# dashboard

A mod for the Claude desktop app that shows a set of repository projects on one page, with
buttons to answer, merge, publish and hand work to a managing session. It is for one way of
working: one Claude Code session, the managing session, steers one session per repository.

The page shows each project's state, its plan, its open pull requests and its checklists of work
done by hand. It also shows the PC's memory and CPU load and the plan usage.

The managing session keeps the plan and the project notes as files in `.claude/orchestrator` in
your user folder. The mod reads those files. It writes there:

- the history;
- the answers;
- the requests;
- the checklists;
- the usage counts.

Any program on the PC that runs the mod can click the page's buttons, with your `gh` login. So do
not run it on a PC that several people use ([SECURITY.md](SECURITY.md)).

## What you need

| What | Why |
|---|---|
| Windows or Linux, with the Claude desktop app | the mod runs inside the app |
| Node.js, as `node` on the PATH | the page's helper and the usage counter run on it |
| The GitHub CLI (`gh`), logged in, recent enough to have `gh release verify` and `gh attestation` | pull requests, checks, merges and releases, and the install checks |
| On Linux, `unzip` | unpacking the release |
| git | the local branches of each project |
| A managing session and its `.claude/orchestrator` folder | the plan and notes the page shows |

## Install

There is no installer. The mod is these five parts, in a mod folder of its own:

- the folders `.claude-plugin`, `hooks`, `server` and `types`;
- the file `tsconfig.json`.

Install from a published release, and check it before you copy it:

```mermaid
flowchart TD
  A[Verify the release from a clone] --> B{vX.Y.Z is verified?}
  B -->|no| X[Stop: install nothing]
  B -->|yes| C[Download and check the copy]
  C --> D{OK and confirmed?}
  D -->|no| X
  D -->|yes| E[Unpack the archive]
  E --> F[Copy the parts into your mod folder]
  F --> G[Name that folder in CLAUDE_CODE_PLUGIN_DIRS]
  G --> H[Restart the app]
  H --> I[Type /dashboard and open the address]
```

Install release 1.1.3 or later: these checks pass only from 1.1.3 on.

Steps 1 to 4 are one block. It stops at the first check that fails, before anything is copied,
and then you install nothing. Run it in Git Bash on Windows, or in a shell on Linux. Set the
values in its first lines:

- `OWNER`: the repository's owner, as its address on GitHub names it.
- `V`: the version, such as `1.2.1`.
- `CLONE`: the folder of a clone of this repository on an up-to-date `main`, such as one from
  `gh repo clone OWNER/orchestrator-dashboard`. Step 1 runs a script of the repository.
- `FOLDER`: the full path of a new, empty folder for the download, outside the clone.
- `MOD`: your mod folder; `~/mods/dashboard` is a made-up path. Make it a new folder for the mod
  only: step 4 replaces folders in it.

```sh
OWNER=OWNER V=X.Y.Z CLONE=~/src/orchestrator-dashboard
FOLDER=/full/path/to/new-empty-folder MOD=~/mods/dashboard
REPO=${OWNER:?}/orchestrator-dashboard ZIP=${FOLDER:?}/orchestrator-dashboard-${V:?}.zip
# 1. Verify the release.
(cd "${CLONE:?}" && GITHUB_REPOSITORY=$REPO GH_REPO=$REPO \
    bash .github/standard/bin/release-verify --tag "v$V" --public) &&
  # 2. Download it, and check the copy.
  gh release download "v$V" --repo "$REPO" --dir "$FOLDER" &&
  (cd "$FOLDER" && sha256sum --check --strict SHA256SUMS) &&
  gh release verify-asset "v$V" "$ZIP" --repo "$REPO" &&
  # 3. Unpack it: with unzip on Linux, with Windows' own tar.exe on Windows.
  if command -v unzip > /dev/null; then unzip -q "$ZIP" -d "$FOLDER"
  else "$SYSTEMROOT/System32/tar.exe" -xf "$ZIP" -C "$FOLDER"; fi &&
  # 4. Copy the five parts into the mod folder.
  (cd "$FOLDER/orchestrator-dashboard-$V" &&
    mkdir -p "${MOD:?}/.claude-plugin" &&
    rm -rf "$MOD/hooks" "$MOD/server" "$MOD/types" &&
    cp -r hooks server types tsconfig.json "$MOD/" &&
    cp .claude-plugin/plugin.json "$MOD/.claude-plugin/") &&
  echo "v$V is copied into $MOD"
```

What each step checks or does:

1. **Verify the release.** `release-verify` must end with `vX.Y.Z is verified`. That means:

   - the release is published, immutable and drafted by GitHub Actions;
   - the checksums match;
   - the archive's release manifest names the tag's commit;
   - with `--public`, GitHub's attestation shows that this repository's release workflow on
     `main` built each asset from the tag's commit.

2. **Download it, and check the copy.** `sha256sum` must say `OK`, and `gh release verify-asset`
   must confirm the archive.

3. **Unpack it.** Windows' own `tar.exe` reads zip archives, and every Windows 10 and 11 PC has
   it. The block calls it by its full path: Git Bash's own `tar` does not read zip archives, and
   Git for Windows has no `unzip`. Both put the folder `orchestrator-dashboard-X.Y.Z` into
   `FOLDER`: the five parts of the mod and the release's own files, as
   [CONTRIBUTING.md](https://github.com/Ochsyp/orchestrator-dashboard/blob/main/CONTRIBUTING.md#release-contract),
   Release contract, lists them.

4. **Copy the five parts into your mod folder.**

   - It replaces the folders `hooks`, `server` and `types` whole, so that no file a release
     removed stays behind.
   - It copies `.claude-plugin/plugin.json` and `tsconfig.json` over the old ones.
   - It leaves `.claude-plugin/types/` to the app, which writes that folder itself.
     `tsconfig.json` extends it, so type checking in an editor works once the app has loaded the
     mod.
   - It leaves the release's own files out: `VERSION`, `LICENSE` and the release manifest.

5. **Name the folder in `CLAUDE_CODE_PLUGIN_DIRS`.** The app reads this setting from its own
   environment, or from the `"env"` block of `settings.json` in the `.claude` folder of your user
   folder. It takes one or more absolute paths, and `~` is allowed:

   ```json
   {
     "env": {
       "CLAUDE_CODE_PLUGIN_DIRS": "~/mods/dashboard"
     }
   }
   ```

   - Add the line to the `"env"` block that is there, and keep its other lines. If there is none,
     add the block beside the other settings. A `settings.json` that is not valid JSON switches
     off your other settings too.
   - Where the setting names other folders already, add yours to them. Separate the paths as
     `PATH` does: with `;` on Windows, with `:` on Linux.
   - On Windows, write the path with `/`, or double each `\`: JSON reads a single `\` as the
     start of an escape.

6. **Restart the app.** It reads the mod's folder only when it starts.

7. **Check that it works.** Type `/dashboard` in a session. It answers "Dashboard is on for this
   session. Open http://127.0.0.1:47821/ in a browser." Open that address.

To try the mod in one terminal session without the setting, start it with
`claude --plugin-dir ~/mods/dashboard`.

### Update

1. Look up the version you have: the `"version"` in `.claude-plugin/plugin.json` of your mod
   folder.
2. Run the block of steps 1 to 4 with the new release: it does an update as it does a first
   install.
3. Read the Migration entry of each release since the one you had, in
   [CHANGELOG.md](CHANGELOG.md).
4. Do what they say. They name whether the app needs a restart and the page a reload, and any
   other step.

### Remove

1. Type `/dashboard off`.
2. Take the folder out of `CLAUDE_CODE_PLUGIN_DIRS`, and keep the rest of `settings.json` as it
   is.
3. Restart the app.
4. Delete the mod folder.

The files in `.claude/orchestrator` stay: the managing session's plan and notes, and all that the
mod wrote there.

## Use it

Type these in a session:

| Command | What it does |
|---|---|
| `/dashboard` or `/dashboard on` | switches the page on and prints its address |
| `/dashboard off` | switches it off |
| `/dashboard status` | tells what each project is doing and whether wake-ups are on |
| `/dashboard quiet` | keeps the page on, but the dashboard no longer wakes the session by itself |
| `/dashboard wake` | turns those wake-ups on again |

While the page is on, the status line under the prompt reads `Dashboard:`, the address and how
many things wait on you.

### Buttons

Every button that changes something:

| Button | What it does | Asks first |
|---|---|---|
| **Answer** | sends your answer to a decision to the managing session as a prompt | no |
| **Merge** | merges an open pull request, pinned to the commit the page showed | yes, naming what the ready check found |
| **Publish** | publishes a drafted release | yes |
| **Auto**, **Do first** | set a project's order | no |
| **Hold** | holds the project and stops its working session | no |
| **Hold all** | holds every session at once | yes |
| **Let sessions run** | ends "Hold all", so sessions may work again | no |
| **Done**, **Skip**, **Did not work** | mark a step of hand work, with an answer or a note where the step asks for one | no |
| **Run** | asks the managing session to type the step's stored command into the Terminal panel | only for a command that cannot be undone |
| **Copy** | puts a step's command on the clipboard; for a command meant for another machine it takes the place of Run, and is the filled button on the current step | no |
| **Request restart** | asks every working session to save before an app restart; it does not restart the app | yes |
| **Cancel the request** | takes the restart request back | no |
| **New feature request**, **Message to this project**, **Add a project** | hand a text to the managing session as a prompt | no |
| **Take it** | tells the managing session to carry out an idea a project offered | no |
| **Not now** | sets an idea aside | no |
| **Send a test alert** | sends an alert to your phone, to see whether alerts arrive there | no |

What the hand-work buttons do to the list:

- A list that must wait for another list shows greyed and without these buttons until that list
  is finished.
- The step card's Previous and Next change nothing. They only let you look at the other steps,
  the list before this one in a chain, and the lists that wait for it.
- While a step's command runs, its list is out of "Needs you".
- While a session fixes the step, Run is off.

The restart band reads "Safe to restart now" only when every working session has saved. A
session list handed in after that, at most five minutes old, must also show none of them working.
A session seen at work after the request must save again.

## What can go wrong

| What you see | What to do |
|---|---|
| "The dashboard cannot start: the system names no user folder (USERPROFILE and HOME are empty) …" | Start the app from an account whose `USERPROFILE` (Windows) or `HOME` (Linux) is set. |
| "Dashboard: port 47821 is in use, so the page cannot be served. Is it on in another session?" | Type `/dashboard off` in the other session, or use its page. The mod tries the port again once a minute. |
| The address does not open | The page's helper, which serves the page, is not running, often because `node` is not on the PATH. Put it there; the mod starts the helper again once a minute. |
| The PC tiles read "PC values unavailable" | The helper has sent no PC readings for a while. They come back on their own once it does. |
| `/dashboard status` says "The dashboard has no data yet." | The page is off, or the mod has not read `plan.json` in `.claude/orchestrator` yet, or there is none. Type `/dashboard`, and check that the managing session has written its plan. |
| "The dashboard cannot use plan.json: …" | Fix `plan.json` as the message says. Until then the page keeps the last board it could build. |
| A card says "GitHub did not answer" | Check that `gh auth status` shows you logged in, and that the PC is online. The next refresh tries again. |
| "GitHub did not answer for the older pull requests …" | The project has more than a hundred merged pull requests, and the oldest could not be read. The page keeps what it knew and asks again every minute. |
| "The dashboard is off in this session. Type /dashboard to switch it on." | Type `/dashboard` in that session. |
| Alerts do not reach your phone | Click **Send a test alert**. The foot of the page says how it went. |

## Layout

| Folder | What it holds |
|---|---|
| `.claude-plugin/` | the mod's manifest, `plugin.json` |
| `hooks/` | the mod: its hooks, the command, the tools and the board, with their tests |
| `server/` | the page's helper, the page and the usage counter, with their tests |
| `types/` | the types the hooks share |
| `ci/` | the CI test stage, the local test run, the Migration check and the release hooks |
| `tests/` | the bats tests of `ci/` |
| `docs/` | the writing rules |
| `.github/` | the workflows, the config and the standard's copies |
| `.githooks/` | the commit and push hooks |

## Where the details are

- [CHANGELOG.md](CHANGELOG.md): what each release changed, and what to do after installing it.
- [SECURITY.md](SECURITY.md): how to report a vulnerability, what the mod trusts and what leaves
  the PC.
- [CONTRIBUTING.md](https://github.com/Ochsyp/orchestrator-dashboard/blob/main/CONTRIBUTING.md):
  how to change the mod, run its tests and make a release.

## Licence

MIT, see [LICENSE](LICENSE).
