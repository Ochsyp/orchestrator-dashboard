#!/usr/bin/env bats
# ci/test-local in a scratch folder, with stub runners for claude, node and bats on PATH.

load helpers

setup() {
    isolate_home
    stub_init
    WORK="$BATS_TEST_TMPDIR/work"
    mkdir -p "$WORK/ci" "$WORK/server" "$WORK/tests"
    cp "$REPO_ROOT/ci/test-local" "$WORK/ci/"
    printf 'export {}\n' > "$WORK/server/a.test.mjs"
    export PATH="$STUB_BIN:$PATH"
    unset CLAUDE_BIN
    runner claude 0
    runner node 0
    runner bats 0
    stub_refuse gh
}

# A runner stub that logs its call and exits with $2.
runner() {
    mkstub "$1" <<< "exit $2"
}

test_local() {
    run --separate-stderr bash -c 'cd "$1" && exec bash ci/test-local' _ "$WORK"
}

@test "it runs the three suites from the repository root, and passes when all three pass" {
    test_local
    [ "$status" -eq 0 ]
    [[ $stderr == *"test-local: the plugin, helper and release tests passed"* ]]
    run cat "$STUB_LOG"
    [ "${lines[0]}" = "claude plugin test ." ]
    [ "${lines[1]}" = "node --test server/a.test.mjs" ]
    [ "${lines[2]}" = "bats tests/" ]
    [ "${#lines[@]}" -eq 3 ]
}

@test "a failing suite fails the run, and the others still run" {
    runner node 1
    test_local
    [ "$status" -eq 1 ]
    [[ $stderr == *"test-local: failed: helper"* ]]
    run cat "$STUB_LOG"
    [ "${#lines[@]}" -eq 3 ]
}

@test "it names every suite that failed" {
    runner claude 1
    runner bats 1
    test_local
    [ "$status" -eq 1 ]
    [[ $stderr == *"test-local: failed: plugin release"* ]]
}

@test "claude comes from CLAUDE_BIN when it is set" {
    mkdir -p "$BATS_TEST_TMPDIR/app"
    printf '#!/bin/bash\nprintf "app claude %%s\\n" "$*" >> "%s"\n' "$STUB_LOG" > "$BATS_TEST_TMPDIR/app/claude"
    chmod +x "$BATS_TEST_TMPDIR/app/claude"
    export CLAUDE_BIN="$BATS_TEST_TMPDIR/app/claude"
    test_local
    [ "$status" -eq 0 ]
    run cat "$STUB_LOG"
    [ "${lines[0]}" = "app claude plugin test ." ]
}

@test "a missing runner stops it before any suite runs" {
    rm "$STUB_BIN/bats"
    # Only the stubs on PATH; bash by its own path, and the runner needs no other program.
    run --separate-stderr env PATH="$STUB_BIN" "$BASH" -c 'cd "$1" && exec "$BASH" ci/test-local' _ "$WORK"
    [ "$status" -eq 2 ]
    [[ $stderr == *"test-local: no bats program on PATH"* ]]
    [ ! -s "$STUB_LOG" ]
}

@test "it counts and edits nothing: stdout stays empty, and gh is never called" {
    test_local
    [ "$status" -eq 0 ]
    [ -z "$output" ]
    run grep -c '^gh' "$STUB_LOG"
    [ "$output" = "0" ]
}
