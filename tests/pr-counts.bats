#!/usr/bin/env bats
# ci/pr-counts against made-up pull_request event files, the way a CI job of GitHub sees them.

load helpers

# The made-up pull request's latest commit, and the three lines ci/test-counts prints for it.
HEAD_SHA=abcdef1234567890abcdef1234567890abcdef12
GOOD=$'Plugin tests: 942 pass, 0 fail (commit abcdef1; no CI job runs them)\nHelper tests: 66 pass, 0 fail\nRelease tests: 23 pass, 0 fail'

setup() {
    isolate_home
    need command jq
    EVENT="$BATS_TEST_TMPDIR/event.json"
    export GITHUB_EVENT_NAME=pull_request GITHUB_EVENT_PATH="$EVENT"
}

# Write the event file: body $1 (the JSON null when $1 is the word null), author $2, branch $3.
event() {
    local body=${1:-} login=${2:-made-up-user} ref=${3:-feat/made-up}
    jq -n --arg body "$body" --arg login "$login" --arg ref "$ref" --arg sha "$HEAD_SHA" \
        --argjson null "$([[ $body == null ]] && echo true || echo false)" \
        '{pull_request: {body: (if $null then null else $body end), user: {login: $login},
          head: {ref: $ref, sha: $sha}}}' > "$EVENT"
}

run_check() {
    run --separate-stderr bash "$REPO_ROOT/ci/pr-counts"
}

@test "the three lines for the latest commit pass" {
    event $'## What and why\n\nA made-up change.\n\n'"$GOOD"$'\n'
    run_check
    [ "$status" -eq 0 ]
    [[ $output == *"commit abcdef1"* ]]
    [ "$stderr" = "" ]
}

@test "the lines in a fenced block, indented, with CRLF line ends pass" {
    local body=$'Test counts for the final commit:\r\n\r\n```\r\n' line
    while IFS= read -r line; do body+="  $line"$'\r\n'; done <<< "$GOOD"
    event "$body"$'```\r\n'
    run_check
    [ "$status" -eq 0 ]
    [ "$stderr" = "" ]
}

@test "an event other than pull_request is not checked" {
    export GITHUB_EVENT_NAME=push
    event 'no lines at all'
    run_check
    [ "$status" -eq 0 ]
    [[ $output == *"not checked"*push* ]]
}

@test "a run without an event file is not checked" {
    unset GITHUB_EVENT_PATH
    run_check
    [ "$status" -eq 0 ]
    [[ $output == *"not checked"* ]]
}

@test "a Dependabot pull request is not checked" {
    event 'Bumps a made-up action.' 'dependabot[bot]' 'dependabot/github_actions/made-up'
    run_check
    [ "$status" -eq 0 ]
    [[ $output == *"not checked"*Dependabot* ]]
}

@test "Dependabot's login on another branch is checked" {
    event 'Bumps a made-up action.' 'dependabot[bot]' 'feat/made-up'
    run_check
    [ "$status" -eq 1 ]
}

@test "a missing line fails and names it" {
    event "$(sed '/^Helper/d' <<< "$GOOD")"
    run_check
    [ "$status" -eq 1 ]
    [[ $stderr == *"no Helper tests line"* ]]
    [[ $stderr != *"Plugin tests"* ]]
}

@test "a null body fails and names all three lines" {
    event null
    run_check
    [ "$status" -eq 1 ]
    [[ $stderr == *"no Plugin tests line"* ]]
    [[ $stderr == *"no Helper tests line"* ]]
    [[ $stderr == *"no Release tests line"* ]]
}

@test "a line given twice fails and names it" {
    event "$GOOD"$'\nRelease tests: 22 pass, 0 fail'
    run_check
    [ "$status" -eq 1 ]
    [[ $stderr == *"Release tests line"*"2 times"* ]]
}

@test "lines for another commit fail and name both commits" {
    event "${GOOD/abcdef1/1234567}"
    run_check
    [ "$status" -eq 1 ]
    [[ $stderr == *"1234567"* ]]
    [[ $stderr == *"abcdef1"* ]]
}

@test "a failed test fails and names its suite" {
    event "${GOOD/Helper tests: 66 pass, 0 fail/Helper tests: 65 pass, 1 fail}"
    run_check
    [ "$status" -eq 1 ]
    [[ $stderr == *"Helper tests"*"1 fail"* ]]
}

@test "a fail count with a leading zero counts as decimal and fails" {
    event "${GOOD/Helper tests: 66 pass, 0 fail/Helper tests: 60 pass, 08 fail}"
    run_check
    [ "$status" -eq 1 ]
    [[ $stderr == *"Helper tests: 08 fail"* ]]
}

@test "a suite with no pass fails: it ran no test" {
    event "${GOOD/Plugin tests: 942 pass/Plugin tests: 0 pass}"
    run_check
    [ "$status" -eq 1 ]
    [[ $stderr == *"Plugin tests: 0 pass"* ]]
}

@test "a line in a list item is not taken, and the message says how it must stand" {
    event "${GOOD/Release tests/- Release tests}"
    run_check
    [ "$status" -eq 1 ]
    [[ $stderr == *"no Release tests line"*"alone on its line"* ]]
}

@test "a count of ? fails and names its suite" {
    event "${GOOD/Plugin tests: 942 pass, 0 fail/Plugin tests: ? pass, ? fail}"
    run_check
    [ "$status" -eq 1 ]
    [[ $stderr == *"Plugin tests"*"no counts"* ]]
}

@test "lines made with uncommitted changes fail" {
    event "${GOOD/abcdef1;/abcdef1 plus uncommitted changes;}"
    run_check
    [ "$status" -eq 1 ]
    [[ $stderr == *"uncommitted changes"* ]]
}

@test "without jq it stops with exit 2" {
    event "$GOOD"
    mkdir "$BATS_TEST_TMPDIR/empty"
    run --separate-stderr env PATH="$BATS_TEST_TMPDIR/empty" "$BASH" "$REPO_ROOT/ci/pr-counts"
    [ "$status" -eq 2 ]
    [[ $stderr == *"jq"* ]]
}
