#!/usr/bin/env bats
# ci/test-counts in a scratch repository, with stub runners for claude, node and bats on PATH,
# and for --pr a stub gh that serves a made-up pull request and a stub pr-text in the repository.

load helpers

setup() {
    isolate_home
    stub_init
    WORK="$BATS_TEST_TMPDIR/work"
    mkdir -p "$WORK/ci" "$WORK/server" "$WORK/tests" "$WORK/.github/standard/bin"
    cp "$REPO_ROOT/ci/test-counts" "$REPO_ROOT/ci/count-lines.bash" "$WORK/ci/"
    cp "$REPO_ROOT/.github/standard/bin/no-skips" "$WORK/.github/standard/bin/"
    gh_stub
    pr_text_stub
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
    run --separate-stderr bash "$WORK/ci/test-counts" "$@"
}

# The made-up pull request 12 the gh stub serves lives in $PR, one file each for its state,
# branch, title and body. gh pr edit copies the body file it gets to $PR/edited.
gh_stub() {
    export PR="$BATS_TEST_TMPDIR/pr"
    mkdir -p "$PR"
    printf 'OPEN' > "$PR/state"
    printf 'main' > "$PR/branch"
    printf 'feat: a made-up change' > "$PR/title"
    printf 'A made-up change.\n' > "$PR/body"
    mkstub gh << 'STUB'
case "$1 $2 $3" in
    'pr view 12')
        cat "$PR/state"; echo; cat "$PR/branch"; echo; cat "$PR/title"; echo; cat "$PR/body" ;;
    'pr edit 12')
        [[ $4 == --body-file ]] || exit 64
        cp "$5" "$PR/edited" ;;
    *) exit 64 ;;
esac
STUB
}

# A pr-text where test-counts calls it, committed in setup: it keeps the body it checks in
# $PR/checked and exits with PR_TEXT_EXIT, 0 when unset.
pr_text_stub() {
    mkstub pr-text << 'STUB'
cp "$2" "$PR/checked"
exit "${PR_TEXT_EXIT:-0}"
STUB
    mv "$STUB_BIN/pr-text" "$WORK/.github/standard/bin/pr-text"
}

# Like path_without_claude for a program that sits beside tools the script needs: each folder of
# PATH that holds $1 is replaced by a folder of links to all its other programs.
path_without() {
    local dir kept='' mirror n=0 file
    while IFS= read -r -d : dir; do
        if [[ -n $dir && -e $dir/$1 ]]; then
            mirror="$BATS_TEST_TMPDIR/path-$((n++))"
            mkdir -p "$mirror"
            for file in "$dir"/*; do
                [[ ${file##*/} == "$1" ]] || ln -s "$file" "$mirror/"
            done
            dir=$mirror
        fi
        [[ -z $dir ]] || kept+=$dir:
    done <<< "$PATH:"
    export PATH=${kept%:}
}

# The three lines of an all-green run on the scratch repository's commit; $1 ends each line.
new_lines() {
    local end=${1:-}
    printf 'Plugin tests: 942 pass, 0 fail (commit %s; no CI job runs them)%s\n' "$COMMIT" "$end"
    printf 'Helper tests: 66 pass, 0 fail%s\nRelease tests: 23 pass, 0 fail%s\n' "$end" "$end"
}
# Lines of an older run, with a failure and a suite that printed no counts.
OLD_LINES=$'Plugin tests: 940 pass, 2 fail (commit 1234567; no CI job runs them)\nHelper tests: 66 pass, 0 fail\nRelease tests: ? pass, ? fail\n'
# The robot emoji as UTF-8 bytes, which mean the same in every locale.
GENERATED=$'\xf0\x9f\xa4\x96 Generated with [a made-up tool](https://example.invalid)'

# No stub call in the log starts with $1.
refute_called() {
    if grep -q "^$1" "$STUB_LOG"; then
        printf 'called: %s\n' "$(grep "^$1" "$STUB_LOG")" >&2
        return 1
    fi
}

# Nothing ran gh pr edit, and the text is unchanged.
refute_edited() {
    refute_called 'gh pr edit'
    [ ! -e "$PR/edited" ]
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

@test "--pr: the old lines are replaced in place and nothing else in the text changes" {
    printf '## What and why\n\nA made-up change.\n\n%s\n\n%s\n' "${OLD_LINES%$'\n'}" "$GENERATED" \
        > "$PR/body"
    run_counts --pr 12
    [ "$status" -eq 0 ]
    [ "$output" = "$(new_lines)" ]
    printf '## What and why\n\nA made-up change.\n\n%s\n\n%s\n' "$(new_lines)" "$GENERATED" \
        > "$BATS_TEST_TMPDIR/want"
    cmp "$PR/edited" "$BATS_TEST_TMPDIR/want"
    [[ $stderr == *"test-counts: the text of pull request 12 gives the lines for commit $COMMIT; push now" ]]
}

@test "--pr: indented lines in a fenced block with CRLF ends keep their indent and line ends" {
    local line body=$'Test counts:\r\n\r\n```\r\n' want=$'Test counts:\r\n\r\n```\r\n'
    while IFS= read -r line; do body+="  $line"$' \r\n'; done <<< "${OLD_LINES%$'\n'}"
    while IFS= read -r line; do want+="  $line"$' \r\n'; done < <(new_lines)
    printf '%s```\r\nMore made-up text, with no line end at the end.' "$body" > "$PR/body"
    printf '%s```\r\nMore made-up text, with no line end at the end.' "$want" \
        > "$BATS_TEST_TMPDIR/want"
    run_counts --pr 12
    [ "$status" -eq 0 ]
    cmp "$PR/edited" "$BATS_TEST_TMPDIR/want"
}

@test "--pr: a text without the lines gets a section above the Generated with line" {
    printf '## What and why\n\nA made-up change.\n%s\n' "$GENERATED" > "$PR/body"
    LC_ALL=C run_counts --pr 12
    [ "$status" -eq 0 ]
    {
        printf '## What and why\n\nA made-up change.\n\n## Test counts for the final commit\n\n```\n'
        new_lines
        printf '```\n\n%s\n' "$GENERATED"
    } > "$BATS_TEST_TMPDIR/want"
    cmp "$PR/edited" "$BATS_TEST_TMPDIR/want"
}

@test "--pr: a text without the lines or a Generated with line gets the section at the end" {
    printf 'A made-up change, with no line end.' > "$PR/body"
    run_counts --pr 12
    [ "$status" -eq 0 ]
    {
        printf 'A made-up change, with no line end.\n\n## Test counts for the final commit\n\n```\n'
        new_lines
        printf '```\n'
    } > "$BATS_TEST_TMPDIR/want"
    cmp "$PR/edited" "$BATS_TEST_TMPDIR/want"
}

@test "--pr: a CRLF text without the lines gets the section with CRLF ends" {
    printf 'A made-up change.\r\n\r\n%s\r\n' "$GENERATED" > "$PR/body"
    run_counts --pr 12
    [ "$status" -eq 0 ]
    {
        printf 'A made-up change.\r\n\r\n## Test counts for the final commit\r\n\r\n```\r\n'
        new_lines $'\r'
        printf '```\r\n\r\n%s\r\n' "$GENERATED"
    } > "$BATS_TEST_TMPDIR/want"
    cmp "$PR/edited" "$BATS_TEST_TMPDIR/want"
}

@test "--pr: the new text goes through pr-text with the pull request's title, then gh pr edit" {
    run_counts --pr 12
    [ "$status" -eq 0 ]
    grep -q "^pr-text feat:\\\\ a\\\\ made-up\\\\ change " "$STUB_LOG"
    cmp "$PR/checked" "$PR/edited"
    [ "$(grep -o '^pr-text\|^gh pr edit' "$STUB_LOG" | tr '\n' ,)" = 'pr-text,gh pr edit,' ]
}

@test "--pr: a failed plugin suite exits 1 and calls no gh" {
    plugin_stub 941 1
    run_counts --pr 12
    [ "$status" -eq 1 ]
    refute_called gh
}

@test "--pr: a failed helper suite exits 1 and calls no gh" {
    node_stub 65 1 0
    run_counts --pr 12
    [ "$status" -eq 1 ]
    refute_called gh
}

@test "--pr: a failed release suite exits 1 and calls no gh" {
    bats_stub 22 1 0
    run_counts --pr 12
    [ "$status" -eq 1 ]
    refute_called gh
}

@test "--pr: a run with uncommitted changes prints the lines, edits nothing and exits 3" {
    printf 'changed\n' >> "$WORK/server/a.test.mjs"
    run_counts --pr 12
    [ "$status" -eq 3 ]
    [ "${#lines[@]}" -eq 3 ]
    [[ $stderr == *"pull request 12 not edited"*"uncommitted changes"* ]]
    refute_edited
}

@test "--pr: a pull request that is not open is not edited, exit 3" {
    printf 'CLOSED' > "$PR/state"
    run_counts --pr 12
    [ "$status" -eq 3 ]
    [ "${#lines[@]}" -eq 3 ]
    [[ $stderr == *"pull request 12 not edited"*"not open"* ]]
    refute_edited
}

@test "--pr: a pull request of another branch is not edited, exit 3" {
    printf 'feat/another' > "$PR/branch"
    run_counts --pr 12
    [ "$status" -eq 3 ]
    [[ $stderr == *"pull request 12 not edited"*"feat/another"*"main"* ]]
    refute_edited
}

@test "--pr: a text with a line twice is not edited, exit 3" {
    printf '%s\n%s' "$OLD_LINES" "$(new_lines | sed -n 2p)" > "$PR/body"
    run_counts --pr 12
    [ "$status" -eq 3 ]
    [[ $stderr == *"pull request 12 not edited"*"Helper tests line"*"more than once"* ]]
    refute_edited
}

@test "--pr: a text with only some of the lines is not edited, exit 3" {
    printf 'A made-up change.\n\n%s' "$(new_lines | sed -n 1,2p)" > "$PR/body"
    run_counts --pr 12
    [ "$status" -eq 3 ]
    [[ $stderr == *"pull request 12 not edited"*"only some"* ]]
    refute_edited
}

@test "--pr: without gh the lines are printed, nothing is edited, exit 3" {
    rm "$STUB_BIN/gh"
    path_without gh
    run_counts --pr 12
    [ "$status" -eq 3 ]
    [ "${#lines[@]}" -eq 3 ]
    [[ $stderr == *"pull request 12 not edited"*"no gh program"* ]]
    [ ! -e "$PR/edited" ]
}

@test "--pr: a gh that cannot read the pull request edits nothing, exit 3" {
    mkstub gh << 'STUB'
echo 'made-up gh error: not signed in' >&2
exit 4
STUB
    run_counts --pr 12
    [ "$status" -eq 3 ]
    [[ $stderr == *"made-up gh error"*"pull request 12 not edited"*"gh cannot read"* ]]
    refute_called 'gh pr edit'
}

@test "--pr: a text pr-text refuses is not edited, exit 3" {
    PR_TEXT_EXIT=1 run_counts --pr 12
    [ "$status" -eq 3 ]
    [ "${#lines[@]}" -eq 3 ]
    [[ $stderr == *"pull request 12 not edited"*"pr-text"* ]]
    refute_edited
}

@test "--pr without a number, or with one that is not digits, is a usage error before any suite" {
    local args
    for args in '--pr' '--pr x' '--pr 1x' '--pr -1' '--pull 12' '--pr 12 13' 'extra'; do
        # shellcheck disable=SC2086 # the arguments split on purpose.
        run_counts $args
        [ "$status" -eq 2 ]
        [[ $stderr == *"usage: ci/test-counts [--pr N]"* ]]
        [ ! -s "$STUB_LOG" ]
    done
}

@test "without --pr neither gh nor pr-text runs" {
    run_counts
    [ "$status" -eq 0 ]
    refute_called gh
    refute_called pr-text
}

@test "--pr: a text with CRLF ends after its first line gets the section with CRLF ends" {
    printf 'A made-up change.\nMore made-up text.\r\n' > "$PR/body"
    run_counts --pr 12
    [ "$status" -eq 0 ]
    {
        printf 'A made-up change.\nMore made-up text.\r\n\r\n## Test counts for the final commit\r\n\r\n```\r\n'
        new_lines $'\r'
        printf '```\r\n'
    } > "$BATS_TEST_TMPDIR/want"
    cmp "$PR/edited" "$BATS_TEST_TMPDIR/want"
}

@test "--pr without ci/count-lines.bash stops with exit 2 before any suite" {
    rm "$WORK/ci/count-lines.bash"
    run_counts --pr 12
    [ "$status" -eq 2 ]
    [[ $stderr == *"test-counts: cannot read ci/count-lines.bash"* ]]
    [ ! -s "$STUB_LOG" ]
}
