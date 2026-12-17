#!/usr/bin/env bats
# ci/migration-check in made-up repositories: a release v1.0.0 with its tag, then a pending 1.0.1
# whose Migration entry the check compares with what changed since that tag.

load helpers

setup() {
    isolate_home
    need command jq
    # release-meta reads these in CI; the made-up repository is not the one CI checks out.
    unset GITHUB_REPOSITORY GITHUB_ACTIONS GITHUB_EVENT_NAME BASE
    WORK="$BATS_TEST_TMPDIR/work"
    mkdir -p "$WORK/ci" "$WORK/.github/standard/bin" "$WORK/hooks" "$WORK/server" \
        "$WORK/types" "$WORK/.claude-plugin"
    cp "$REPO_ROOT/ci/migration-check" "$WORK/ci/"
    cp "$REPO_ROOT/.github/standard/bin/release-meta" "$WORK/.github/standard/bin/"
    printf 'export {}\n' > "$WORK/hooks/register.ts"
    printf 'export {}\n' > "$WORK/hooks/register.test.ts"
    printf 'export {}\n' > "$WORK/server/helper.mjs"
    printf '<!doctype html>\n' > "$WORK/server/page.html"
    printf 'export {}\n' > "$WORK/types/index.d.ts"
    printf '{}\n' > "$WORK/tsconfig.json"
    printf 'A made-up mod.\n' > "$WORK/README.md"
    plugin_json 1.0.0
    printf '1.0.0\n' > "$WORK/VERSION"
    changelog 1.0.0 none
    git init -q -b main "$WORK"
    git -C "$WORK" config user.name "Test User"
    git -C "$WORK" config user.email "test@example.invalid"
    git -C "$WORK" config commit.gpgsign false
    git -C "$WORK" add -A
    git -C "$WORK" commit -q -m "chore: release 1.0.0"
    git -C "$WORK" tag v1.0.0
}

# Write .claude-plugin/plugin.json with version $1, the description in DESCRIPTION and, when
# ENGINE is set, an engines object whose own version is ENGINE.
plugin_json() {
    local engines=''
    [[ -z ${ENGINE:-} ]] || engines=$(printf ',\n  "engines": {\n    "version": "%s"\n  }' "$ENGINE")
    printf '{\n  "name": "made-up",\n  "version": "%s",\n  "description": "%s"%s\n}\n' \
        "$1" "${DESCRIPTION:-A made-up mod.}" "$engines" > "$WORK/.claude-plugin/plugin.json"
}

# Write CHANGELOG.md with the sections from $1 down to 1.0.0 (1.0.1 or 1.0.0). $2 is the
# Migration entry of the top section, as Markdown lines, or "none" for no Migration subsection.
changelog() {
    local top=$1 migration=$2
    {
        printf '# Changelog\n\nAll notable changes to this project are listed here. The format follows\n'
        printf '[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow\n'
        printf '[Semantic Versioning](https://semver.org/spec/v2.0.0.html).\n\n## [Unreleased]\n\n'
        if [[ $top == 1.0.1 ]]; then
            printf '## [1.0.1] - 2026-01-02\n\n'
            [[ $migration == none ]] || printf '### Migration\n\n%s\n\n' "$migration"
            printf '### Fixed\n\n- A made-up fix.\n\n'
        fi
        printf '## [1.0.0] - 2026-01-01\n\n'
        [[ $top == 1.0.1 || $migration == none ]] || printf '### Migration\n\n%s\n\n' "$migration"
        printf '### Added\n\n- The first made-up release.\n\n'
        printf '[Unreleased]: https://github.com/made-up/mod/compare/v%s...HEAD\n' "$top"
        [[ $top != 1.0.1 ]] ||
            printf '[1.0.1]: https://github.com/made-up/mod/compare/v1.0.0...v1.0.1\n'
        printf '[1.0.0]: https://github.com/made-up/mod/releases/tag/v1.0.0\n'
    } > "$WORK/CHANGELOG.md"
}

# Change each file named, by a line added at its end.
touch_files() {
    local file
    for file in "$@"; do
        printf '// changed\n' >> "$WORK/$file"
    done
}

# Commit release 1.0.1 with Migration entry $1 ("none" for none) over whatever the test changed.
release() {
    printf '1.0.1\n' > "$WORK/VERSION"
    plugin_json 1.0.1
    changelog 1.0.1 "$1"
    git -C "$WORK" add -A
    git -C "$WORK" commit -q -m "chore: release 1.0.1"
}

run_check() {
    cd "$WORK"
    run --separate-stderr bash ci/migration-check
}

RESTART='- After installing, restart the Claude app: it reads the mod'"'"'s folder only when it starts.
  The page itself did not change, so it needs no reload.'
RELOAD_ONLY='- The page changed: reload it in the browser. The app needs no restart.'

@test "a hook changed and a restart is named: it passes" {
    touch_files hooks/register.ts
    release "$RESTART"
    run_check
    [ "$status" -eq 0 ]
    [[ $output == *"1.0.1"*"v1.0.0"* ]]
    [ "$stderr" = "" ]
}

@test "a hook changed and the entry asks for no restart: rule 1 fails and names the file" {
    touch_files hooks/register.ts
    release "$RELOAD_ONLY"
    run_check
    [ "$status" -eq 1 ]
    [[ $stderr == *"restart"*"hooks/register.ts"* ]]
}

@test "a loaded file changed and there is no Migration entry: rule 1 fails" {
    touch_files tsconfig.json
    release none
    run_check
    [ "$status" -eq 1 ]
    [[ $stderr == *"restart"*"tsconfig.json"* ]]
}

@test "a server file other than the page counts as loaded, the first one is named" {
    touch_files types/index.d.ts server/helper.mjs
    release '- Nothing to do.'
    run_check
    [ "$status" -eq 1 ]
    [[ $stderr == *"server/helper.mjs"* ]]
    [[ $stderr != *"types/index.d.ts"* ]]
}

@test "the page changed and the entry asks for no reload: rule 2 fails" {
    touch_files hooks/register.ts server/page.html
    release "$RESTART"
    run_check
    [ "$status" -eq 1 ]
    [[ $stderr == *"reload"*"server/page.html"* ]]
}

@test "the page changed and a reload is asked for, with no restart: it passes" {
    touch_files server/page.html
    release "$RELOAD_ONLY"
    run_check
    [ "$status" -eq 0 ]
    [ "$stderr" = "" ]
}

@test "the page did not change and a reload is asked for: rule 3 fails (the 786e5cb wording)" {
    touch_files hooks/register.ts
    release '- After installing, restart the Claude app: it reads the mod'"'"'s folder only when it starts. Then
  reload the dashboard page, because the page itself changed.'
    run_check
    [ "$status" -eq 1 ]
    [[ $stderr == *"reload"* ]]
    [[ $stderr == *"server/page.html"* ]]
}

@test "the app restart and reload wordings of 1.1.0 pass when hooks and page changed" {
    touch_files hooks/register.ts server/page.html
    release '- The page changed: reload it after the app restart.'
    run_check
    [ "$status" -eq 0 ]
    [ "$stderr" = "" ]
}

@test "\"no\" and \"reload\" on two lines still read as no reload" {
    touch_files hooks/register.ts
    release '- After installing, Restart the Claude app. The page did not change, so it needs no
  reload.'
    run_check
    [ "$status" -eq 0 ]
    [ "$stderr" = "" ]
}

@test "a restart named with no loaded file changed only warns" {
    touch_files README.md
    release "$RESTART"
    run_check
    [ "$status" -eq 0 ]
    [[ $stderr == *"warning"*"restart"* ]]
}

@test "test files do not count as loaded" {
    touch_files hooks/register.test.ts README.md
    release none
    run_check
    [ "$status" -eq 0 ]
    [ "$stderr" = "" ]
}

@test "plugin.json with only its version changed does not count as loaded" {
    release none
    run_check
    [ "$status" -eq 0 ]
    [ "$stderr" = "" ]
}

@test "plugin.json with more than its version changed counts as loaded" {
    DESCRIPTION='A made-up mod, described anew.'
    release none
    run_check
    [ "$status" -eq 1 ]
    [[ $stderr == *".claude-plugin/plugin.json"* ]]
}

@test "a nested version in plugin.json is more than its version" {
    ENGINE=1
    plugin_json 1.0.0
    git -C "$WORK" commit -q -am "feat: an engines object"
    git -C "$WORK" tag -f v1.0.0 > /dev/null
    ENGINE=2
    release none
    run_check
    [ "$status" -eq 1 ]
    [[ $stderr == *".claude-plugin/plugin.json"* ]]
}

@test "a hook whose name git would quote still counts as loaded" {
    printf 'export {}\n' > "$WORK/$(printf 'hooks/gr\303\266\303\237e.ts')"
    release none
    run_check
    [ "$status" -eq 1 ]
    [[ $stderr == *"restart is missing"*"hooks/gr"* ]]
}

@test "a file that moved out of hooks/ counts as a change of hooks/" {
    mkdir -p "$WORK/docs"
    git -C "$WORK" mv hooks/register.ts docs/register.ts
    release none
    run_check
    [ "$status" -eq 1 ]
    [[ $stderr == *"hooks/register.ts"* ]]
}

@test "no release waits: not checked, exit 0" {
    touch_files hooks/register.ts
    git -C "$WORK" commit -q -am "fix: a made-up fix"
    run_check
    [ "$status" -eq 0 ]
    [[ $output == *"not checked"*"released"* ]]
    [ "$stderr" = "" ]
}

@test "an unreleased X.Y.Z-dev is not checked either" {
    printf '1.0.1-dev\n' > "$WORK/VERSION"
    git -C "$WORK" commit -q -am "chore: start 1.0.1"
    run_check
    [ "$status" -eq 0 ]
    [[ $output == *"not checked"*"unreleased"* ]]
}

@test "a pending first release with no earlier tag: exit 2" {
    git -C "$WORK" tag -d v1.0.0 > /dev/null
    run_check
    [ "$status" -eq 2 ]
    [[ $stderr == *"no earlier tag"* ]]
}

@test "VERSION with no section of its own: exit 2 with release-meta's reason" {
    release none
    printf '1.0.2\n' > "$WORK/VERSION"
    git -C "$WORK" commit -q -am "chore: a VERSION without its section"
    run_check
    [ "$status" -eq 2 ]
    [[ $stderr == *"release-meta"*"1.0.2"* ]]
}

@test "outside a git repository: exit 2" {
    rm -rf "$WORK/.git"
    export GIT_CEILING_DIRECTORIES="$BATS_TEST_TMPDIR"
    run_check
    [ "$status" -eq 2 ]
}

# --suggest: the Migration line the next release needs, in one of four fixed wordings.

BOTH='- After installing, restart the Claude app: it reads the mod'"'"'s folder only when it starts. Then
  reload the dashboard page in the browser, because the page itself changed.'
RESTART_ONLY='- After installing, restart the Claude app: it reads the mod'"'"'s folder only when it starts. The page
  itself did not change, so it needs no reload.'
RELOAD_NEEDED='- After installing, reload the dashboard page in the browser, because the page itself changed. The
  app needs no restart: nothing it reads at its start changed.'
NEITHER='- Nothing to do after installing: the app needs no restart and the page no reload.'

run_suggest() {
    cd "$WORK" || return
    run --separate-stderr bash ci/migration-check --suggest
}

# Commit the files the test changed, as a fix before any release is prepared.
commit_fix() {
    git -C "$WORK" add -A
    git -C "$WORK" commit -q -m "fix: a made-up fix"
}

@test "--suggest: a hook and the page changed: restart and reload, and stderr says why" {
    touch_files hooks/register.ts server/page.html
    commit_fix
    run_suggest
    [ "$status" -eq 0 ]
    [ "$output" = "$BOTH" ]
    [[ $stderr == *"restart: hooks/register.ts changed since v1.0.0"* ]]
    [[ $stderr == *"reload: server/page.html changed since v1.0.0"* ]]
}

@test "--suggest: a loaded file changed, the page did not: restart only, the first file named" {
    touch_files types/index.d.ts server/helper.mjs
    commit_fix
    run_suggest
    [ "$status" -eq 0 ]
    [ "$output" = "$RESTART_ONLY" ]
    [[ $stderr == *"restart: server/helper.mjs changed since v1.0.0"* ]]
}

@test "--suggest: only the page changed: reload only" {
    touch_files server/page.html
    commit_fix
    run_suggest
    [ "$status" -eq 0 ]
    [ "$output" = "$RELOAD_NEEDED" ]
}

@test "--suggest: only README and a test file changed: nothing to do" {
    touch_files README.md hooks/register.test.ts
    commit_fix
    run_suggest
    [ "$status" -eq 0 ]
    [ "$output" = "$NEITHER" ]
}

@test "--suggest: each of the four lines passes the check, without a warning" {
    local files
    for files in "hooks/register.ts server/page.html" "tsconfig.json" "server/page.html" "README.md"; do
        cd "$BATS_TEST_TMPDIR"
        rm -rf "$WORK"
        setup
        # shellcheck disable=SC2086
        touch_files $files
        commit_fix
        run_suggest
        [ "$status" -eq 0 ]
        release "$output"
        run_check
        [ "$status" -eq 0 ]
        [ "$stderr" = "" ]
    done
}

@test "--suggest: before release-prepare it suggests, and never says \"not checked\"" {
    touch_files hooks/register.ts
    commit_fix
    run_suggest
    [ "$status" -eq 0 ]
    [ "$output" = "$RESTART_ONLY" ]
    [[ $output$stderr != *"not checked"* ]]
}

@test "--suggest: while a release waits it compares with the tag before it" {
    touch_files server/page.html
    release none
    run_suggest
    [ "$status" -eq 0 ]
    [ "$output" = "$RELOAD_NEEDED" ]
    [[ $stderr == *"since v1.0.0"* ]]
}

@test "--suggest: with no tag at all: exit 2" {
    git -C "$WORK" tag -d v1.0.0 > /dev/null
    run_suggest
    [ "$status" -eq 2 ]
    [[ $stderr == *"no earlier tag"* ]]
    [ "$output" = "" ]
}

@test "--suggest: plugin.json changed beyond its version and no jq: exit 2" {
    DESCRIPTION='A made-up mod, described anew.'
    plugin_json 1.0.0
    commit_fix
    local bin="$BATS_TEST_TMPDIR/bin" tool
    mkdir -p "$bin"
    for tool in bash git sed awk tr cat grep env dirname sort head tail date cut wc uniq; do
        ln -s "$(command -v "$tool")" "$bin/$tool"
    done
    cd "$WORK"
    run --separate-stderr env PATH="$bin" bash ci/migration-check --suggest
    [ "$status" -eq 2 ]
    [[ $stderr == *"no jq program"* ]]
    [ "$output" = "" ]
}

@test "--suggest: a bad argument: exit 2 with the usage" {
    cd "$WORK"
    run --separate-stderr bash ci/migration-check --sugest
    [ "$status" -eq 2 ]
    [[ $stderr == *"usage: ci/migration-check [--suggest]"* ]]
}

@test "--suggest: uncommitted changes are not counted, and stderr says so" {
    touch_files hooks/register.ts
    run_suggest
    [ "$status" -eq 0 ]
    [ "$output" = "$NEITHER" ]
    [[ $stderr == *"uncommitted changes, untracked files included, are not counted"* ]]
}
