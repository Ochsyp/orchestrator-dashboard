#!/usr/bin/env bats
# ci/test-counts in a scratch repository, with stub runners for claude, node and bats on PATH.

load helpers

setup() {
    isolate_home
    stub_init
    WORK="$BATS_TEST_TMPDIR/work"
    mkdir -p "$WORK/ci" "$WORK/server" "$WORK/tests" "$WORK/.github/standard/bin"
    cp "$REPO_ROOT/ci/test-counts" "$WORK/ci/"
    cp "$REPO_ROOT/.github/standard/bin/no-skips" "$WORK/.github/standard/bin/"
    printf 'export {}\n' > "$WORK/server/a.test.mjs"
    git init -q -b main "$WORK"
    git -C "$WORK" config user.name "Test User"
    git -C "$WORK" config user.email "test@example.invalid"
    git -C "$WORK" add -A
    git -C "$WORK" commit -q -m "chore: the scratch repository"
    COMMIT=$(git -C "$WORK" rev-parse --short HEAD)
    export PATH="$STUB_BIN:$PATH"
    unset CLAUDE_BIN
    plugin_stub 942 0
    node_stub 66 0 0
    bats_stub 23 0 0
}

# A claude stub that prints the plugin runner's summary: $1 pass, $2 fail, $3 skip if given.
plugin_stub() {
    local skip=''
    [[ -z ${3:-} ]] || skip=$(printf ' %s skip\\n' "$3")
    mkstub claude << EOF
printf '(pass) a made-up test\\n\\n %s pass\\n$skip %s fail\\nRan %s tests across 1 file.\\n' $1 $2 $(($1 + $2 + ${3:-0}))
exit $(($2 > 0))
EOF
}

# A node stub that prints node's TAP summary: $1 pass, $2 fail, $3 skipped.
node_stub() {
    local total=$(($1 + $2 + $3)) i lines=''
    for ((i = 1; i <= total; i++)); do
        if ((i <= $1)); then lines+="ok $i - made up\\n"
        elif ((i <= $1 + $2)); then lines+="not ok $i - made up\\n"
        else lines+="ok $i - made up # SKIP\\n"; fi
    done
    mkstub node << EOF
printf 'TAP version 13\\n${lines}1..$total\\n# tests $total\\n# pass $1\\n# fail $2\\n# skipped $3\\n# todo 0\\n'
exit $(($2 > 0))
EOF
}

# A bats stub that prints bats' TAP: $1 pass, $2 fail, $3 skipped.
bats_stub() {
    local total=$(($1 + $2 + $3)) i lines=''
    for ((i = 1; i <= total; i++)); do
        if ((i <= $1)); then lines+="ok $i made up\\n"
        elif ((i <= $1 + $2)); then lines+="not ok $i made up\\n"
        else lines+="ok $i made up # skip it needs a tool\\n"; fi
    done
    mkstub bats << EOF
printf '1..$total\\n$lines'
exit $(($2 > 0))
EOF
}

# Drop from PATH every folder that holds a claude, so that only the test decides which one runs.
path_without_claude() {
    local dir kept=
    while IFS= read -r -d : dir; do
        [[ -z $dir || -e $dir/claude ]] || kept+=$dir:
    done <<< "$PATH:"
    export PATH=${kept%:}
}

run_counts() {
    run --separate-stderr bash "$WORK/ci/test-counts"
}

@test "all green: the three lines to paste, exit 0, each runner called from the root" {
    cd "$BATS_TEST_TMPDIR"
    run_counts
    [ "$status" -eq 0 ]
    [ "${lines[0]}" = "Plugin tests: 942 pass, 0 fail (commit $COMMIT; no CI job runs them)" ]
    [ "${lines[1]}" = "Helper tests: 66 pass, 0 fail" ]
    [ "${lines[2]}" = "Release tests: 23 pass, 0 fail" ]
    [ "${#lines[@]}" -eq 3 ]
    grep -qx 'claude plugin test .' "$STUB_LOG"
    grep -qx 'node --test --test-reporter=tap server/a.test.mjs' "$STUB_LOG"
    grep -qx 'bats --tap tests/' "$STUB_LOG"
}

@test "the runners' own output goes to stderr, apart from the lines to paste" {
    run_counts
    [ "$status" -eq 0 ]
    [[ $stderr == *"(pass) a made-up test"* ]]
    [[ $stderr == *"# pass 66"* ]]
    [[ $output != *"made up"* ]]
}

@test "a failed plugin test gives a non-zero exit that names the plugin tests" {
    plugin_stub 941 1
    run_counts
    [ "$status" -ne 0 ]
    [ "${lines[0]}" = "Plugin tests: 941 pass, 1 fail (commit $COMMIT; no CI job runs them)" ]
    [[ $stderr == *"test-counts: plugin tests"* ]]
}

@test "a failed helper test gives a non-zero exit that names the helper tests" {
    node_stub 65 1 0
    run_counts
    [ "$status" -ne 0 ]
    [ "${lines[1]}" = "Helper tests: 65 pass, 1 fail" ]
    [[ $stderr == *"test-counts: helper tests"* ]]
}

@test "a failed release test gives a non-zero exit that names the release tests" {
    bats_stub 22 1 0
    run_counts
    [ "$status" -ne 0 ]
    [ "${lines[2]}" = "Release tests: 22 pass, 1 fail" ]
    [[ $stderr == *"test-counts: release tests"* ]]
}

@test "a skipped plugin test gives a non-zero exit" {
    plugin_stub 941 0 1
    run_counts
    [ "$status" -ne 0 ]
    [[ $stderr == *"test-counts: plugin tests"*skip* ]]
}

@test "a skipped helper test gives a non-zero exit" {
    node_stub 65 0 1
    run_counts
    [ "$status" -ne 0 ]
    [[ $stderr == *"test-counts: helper tests"* ]]
}

@test "a skipped release test gives a non-zero exit" {
    bats_stub 22 0 1
    run_counts
    [ "$status" -ne 0 ]
    [[ $stderr == *"test-counts: release tests"* ]]
}

@test "a runner that prints no summary gives a non-zero exit that names its suite" {
    mkstub claude << 'EOF'
echo 'error: the runner could not start' >&2
exit 0
EOF
    run_counts
    [ "$status" -ne 0 ]
    [[ $stderr == *"test-counts: plugin tests"* ]]
}

@test "a missing claude gives a clear message and runs no suite" {
    path_without_claude
    run_counts
    [ "$status" -ne 0 ]
    [[ $stderr == *"no claude program"*"CLAUDE_BIN"* ]]
    [ "$output" = "" ]
    [ ! -s "$STUB_LOG" ]
}

@test "CLAUDE_BIN names the claude program when PATH has none" {
    mkdir "$BATS_TEST_TMPDIR/app"
    mv "$STUB_BIN/claude" "$BATS_TEST_TMPDIR/app/claude"
    path_without_claude
    CLAUDE_BIN="$BATS_TEST_TMPDIR/app/claude" run_counts
    [ "$status" -eq 0 ]
    grep -qx 'claude plugin test .' "$STUB_LOG"
}

@test "a CLAUDE_BIN that is no program gives a clear message" {
    CLAUDE_BIN="$BATS_TEST_TMPDIR/missing/claude" run_counts
    [ "$status" -ne 0 ]
    [[ $stderr == *"CLAUDE_BIN"* ]]
    [ ! -s "$STUB_LOG" ]
}

@test "uncommitted changes are named beside the commit" {
    printf 'changed\n' >> "$WORK/server/a.test.mjs"
    run_counts
    [ "$status" -eq 0 ]
    [ "${lines[0]}" = "Plugin tests: 942 pass, 0 fail (commit $COMMIT plus uncommitted changes; no CI job runs them)" ]
}

@test "the commit is the one the suites started on, though another is made during the run" {
    mkstub claude << 'EOF2'
git commit -q --allow-empty -m "chore: made during the run"
printf ' 942 pass\n 0 fail\n'
EOF2
    run_counts
    [ "$status" -eq 0 ]
    [ "${lines[0]}" = "Plugin tests: 942 pass, 0 fail (commit $COMMIT; no CI job runs them)" ]
}

@test "a relative CLAUDE_BIN means the caller's folder" {
    mkdir "$BATS_TEST_TMPDIR/app"
    mv "$STUB_BIN/claude" "$BATS_TEST_TMPDIR/app/claude"
    path_without_claude
    cd "$BATS_TEST_TMPDIR/app"
    CLAUDE_BIN=./claude run_counts
    [ "$status" -eq 0 ]
    grep -qx 'claude plugin test .' "$STUB_LOG"
}

@test "started by its bare name from inside ci/, it still runs from the root" {
    cd "$WORK/ci"
    run --separate-stderr bash test-counts
    [ "$status" -eq 0 ]
    [ "${lines[2]}" = "Release tests: 23 pass, 0 fail" ]
}

@test "outside a git clone it says so and runs no suite" {
    rm -rf "$WORK/.git"
    run_counts
    [ "$status" -eq 2 ]
    [[ $stderr == *"no git commit"* ]]
    [ ! -s "$STUB_LOG" ]
}
