#!/usr/bin/env bats
# The release hooks ci/release-build and ci/release-check, in a scratch repository of a made-up
# mod, and the standard's release-build that runs them.

load helpers

NAME=example-mod
VERSION=1.2.3
PREFIX=$NAME-$VERSION
ARCHIVE=$PREFIX.zip

setup() {
    isolate_home
    MOD="$BATS_TEST_TMPDIR/mod"
    mkdir -p "$MOD/.github/standard" "$MOD/.githooks" "$MOD/.claude-plugin" "$MOD/hooks" \
        "$MOD/server" "$MOD/types" "$MOD/ci"
    # conf reads the rule packs; the scratch repository turns no hook on.
    cp -R "$REPO_ROOT/.github/standard/bin" "$MOD/.github/standard/bin"
    cp -R "$REPO_ROOT/.githooks/rules" "$MOD/.githooks/rules"
    cp "$REPO_ROOT/ci/release-build" "$REPO_ROOT/ci/release-check" "$REPO_ROOT/ci/release-zip" "$MOD/ci/"
    printf 'NAME=%s\nVISIBILITY=private\nCI_STAGES=\nRELEASE_KIND=zip\n' "$NAME" \
        > "$MOD/.github/standard.conf"
    printf '%s\n' "$VERSION" > "$MOD/VERSION"
    write_plugin "$VERSION"
    printf '{ "modules": ["./register.tsx"] }\n' > "$MOD/hooks/hooks.json"
    printf 'export {}\n' > "$MOD/hooks/register.tsx"
    printf 'export {}\n' > "$MOD/hooks/register.test.ts"
    printf '// helper\n' > "$MOD/server/helper.mjs"
    printf '<!doctype html>\n' > "$MOD/server/page.html"
    printf 'export {}\n' > "$MOD/types/index.d.ts"
    printf '{}\n' > "$MOD/tsconfig.json"
    printf 'MIT License\n' > "$MOD/LICENSE"
    printf '# Example mod\n' > "$MOD/README.md"
    write_changelog
    printf 'untracked\n' > "$MOD/hooks/scratch.ts"
    git init -q -b main "$MOD"
    git -C "$MOD" config user.name "Test User"
    git -C "$MOD" config user.email "test@example.invalid"
    git -C "$MOD" config core.autocrlf false
    git -C "$MOD" add -- . ':!hooks/scratch.ts'
    git -C "$MOD" commit -q -m "chore: the made-up mod"
    COMMIT=$(git -C "$MOD" rev-parse HEAD)
    OUT="$BATS_TEST_TMPDIR/out"
    mkdir -p "$OUT/assets"
}

# Write .claude-plugin/plugin.json with the version $1.
write_plugin() {
    printf '{\n  "name": "example",\n  "version": "%s",\n  "description": "made up"\n}\n' "$1" \
        > "$MOD/.claude-plugin/plugin.json"
}

write_changelog() {
    cat > "$MOD/CHANGELOG.md" << EOF
# Changelog

All notable changes to this project are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [$VERSION] - 2026-01-02

### Added

- The made-up mod.

[Unreleased]: https://github.com/example-owner/$NAME/compare/v$VERSION...HEAD
[$VERSION]: https://github.com/example-owner/$NAME/releases/tag/v$VERSION
EOF
}

# Commit every change in the scratch repository and set COMMIT.
commit_all() {
    git -C "$MOD" add -A -- . ':!hooks/scratch.ts'
    git -C "$MOD" commit -q -m "chore: $1"
    COMMIT=$(git -C "$MOD" rev-parse HEAD)
}

build() {
    (cd "$MOD" && ./ci/release-build --version "$VERSION" --commit "$COMMIT" --out "$OUT")
}

check() {
    (cd "$MOD" && ./ci/release-check --archive "$1" --version "$VERSION")
}

# The archive is read with ci/release-zip, as ci/release-check reads it: no unzip is needed.
members() {
    "$REPO_ROOT/ci/release-zip" list "$1" | LC_ALL=C sort
}

member() {
    "$REPO_ROOT/ci/release-zip" read "$1" "$2"
}

@test "the build packs the mod's five parts, VERSION and LICENSE as the commit holds them, under NAME-VERSION/" {
    run build
    [ "$status" -eq 0 ]
    [ -f "$OUT/assets/$ARCHIVE" ]
    run members "$OUT/assets/$ARCHIVE"
    [ "$status" -eq 0 ]
    expected=$(printf '%s\n' "$PREFIX/" "$PREFIX/.claude-plugin/" \
        "$PREFIX/.claude-plugin/plugin.json" "$PREFIX/$NAME-release.json" "$PREFIX/hooks/" \
        "$PREFIX/hooks/hooks.json" "$PREFIX/hooks/register.test.ts" "$PREFIX/hooks/register.tsx" \
        "$PREFIX/LICENSE" \
        "$PREFIX/server/" "$PREFIX/server/helper.mjs" "$PREFIX/server/page.html" \
        "$PREFIX/tsconfig.json" "$PREFIX/types/" "$PREFIX/types/index.d.ts" "$PREFIX/VERSION" |
        LC_ALL=C sort)
    [ "$output" = "$expected" ]
    run member "$OUT/assets/$ARCHIVE" "$PREFIX/VERSION"
    [ "$output" = "$VERSION" ]
}

@test "the build writes nothing but the archive, and nothing beside assets/" {
    run build
    [ "$status" -eq 0 ]
    [ "$(ls -A "$OUT")" = assets ]
    [ "$(ls -A "$OUT/assets")" = "$ARCHIVE" ]
}

@test "the release manifest in the archive names the name, version, tag and commit" {
    run build
    [ "$status" -eq 0 ]
    run member "$OUT/assets/$ARCHIVE" "$PREFIX/$NAME-release.json"
    [ "$status" -eq 0 ]
    expected=$(printf '{\n  "schema": 1,\n  "name": "%s",\n  "version": "%s",\n  "tag": "v%s",\n  "commit": "%s"\n}' \
        "$NAME" "$VERSION" "$VERSION" "$COMMIT")
    [ "$output" = "$expected" ]
}

@test "the archive holds the committed bytes, not the working tree's" {
    printf 'changed after the commit\n' > "$MOD/server/helper.mjs"
    run build
    [ "$status" -eq 0 ]
    run member "$OUT/assets/$ARCHIVE" "$PREFIX/server/helper.mjs"
    [ "$output" = "// helper" ]
}

@test "a RELEASE_MANIFEST in the config names the manifest file" {
    printf 'RELEASE_MANIFEST=mod.json\n' >> "$MOD/.github/standard.conf"
    run build
    [ "$status" -eq 0 ]
    run member "$OUT/assets/$ARCHIVE" "$PREFIX/mod.json"
    [ "$status" -eq 0 ]
}

@test "two builds of one commit are the same, byte for byte" {
    run build
    [ "$status" -eq 0 ]
    mkdir -p "$BATS_TEST_TMPDIR/second/assets"
    (cd "$MOD" && ./ci/release-build --version "$VERSION" --commit "$COMMIT" \
        --out "$BATS_TEST_TMPDIR/second" --dry-run)
    cmp "$OUT/assets/$ARCHIVE" "$BATS_TEST_TMPDIR/second/assets/$ARCHIVE"
}

@test "the build refuses a commit that lacks one of the five parts" {
    git -C "$MOD" rm -q -r types
    commit_all "no types"
    run build
    [ "$status" -eq 1 ]
    [[ $output == *"holds no types"* ]]
    [ ! -e "$OUT/assets/$ARCHIVE" ]
}

@test "the build refuses a tree that holds the release manifest already" {
    printf '{}\n' > "$MOD/$NAME-release.json"
    commit_all "a manifest of its own"
    run build
    [ "$status" -eq 1 ]
    [[ $output == *"holds $NAME-release.json already"* ]]
}

@test "the build refuses an output folder without assets/" {
    run bash -c 'cd "$1" && ./ci/release-build --version "$2" --commit "$3" --out "$4"' _ \
        "$MOD" "$VERSION" "$COMMIT" "$BATS_TEST_TMPDIR/nowhere"
    [ "$status" -eq 1 ]
}

@test "the build answers 64 to a wrong call" {
    run bash -c 'cd "$1" && ./ci/release-build --version 1.2 --commit "$2" --out "$3"' _ \
        "$MOD" "$COMMIT" "$OUT"
    [ "$status" -eq 64 ]
    run bash -c 'cd "$1" && ./ci/release-build --version "$2" --commit abc --out "$3"' _ \
        "$MOD" "$VERSION" "$OUT"
    [ "$status" -eq 64 ]
    run bash -c 'cd "$1" && ./ci/release-build --version "$2" --commit "$3"' _ \
        "$MOD" "$VERSION" "$COMMIT"
    [ "$status" -eq 64 ]
}

@test "the check passes the archive of the build" {
    build
    run check "$OUT/assets/$ARCHIVE"
    [ "$status" -eq 0 ]
}

@test "the check refuses an archive whose plugin.json names another version" {
    write_plugin 1.2.2
    commit_all "an old plugin version"
    build
    run check "$OUT/assets/$ARCHIVE"
    [ "$status" -eq 1 ]
    [[ $output == *"plugin.json names version 1.2.2, not $VERSION"* ]]
}

@test "the check refuses an archive with more than the mod at its top" {
    git -C "$MOD" archive --format=zip --prefix="$PREFIX/" HEAD > "$BATS_TEST_TMPDIR/$ARCHIVE"
    run check "$BATS_TEST_TMPDIR/$ARCHIVE"
    [ "$status" -eq 1 ]
    [[ $output == *"holds README.md"* ]]
}

@test "the check refuses an archive without the release manifest" {
    git -C "$MOD" archive --format=zip --prefix="$PREFIX/" HEAD -- .claude-plugin hooks server \
        types tsconfig.json > "$BATS_TEST_TMPDIR/$ARCHIVE"
    run check "$BATS_TEST_TMPDIR/$ARCHIVE"
    [ "$status" -eq 1 ]
    [[ $output == *"holds no $NAME-release.json"* ]]
}

@test "the build refuses a commit without VERSION" {
    git -C "$MOD" rm -q VERSION
    commit_all "no VERSION"
    run build
    [ "$status" -eq 1 ]
    [[ $output == *"the commit holds no VERSION"* ]]
}

@test "the check refuses an archive without VERSION" {
    printf '{}\n' > "$BATS_TEST_TMPDIR/$NAME-release.json"
    git -C "$MOD" archive --format=zip --prefix="$PREFIX/" \
        --add-file="$BATS_TEST_TMPDIR/$NAME-release.json" HEAD -- .claude-plugin hooks server \
        types tsconfig.json > "$BATS_TEST_TMPDIR/$ARCHIVE"
    run check "$BATS_TEST_TMPDIR/$ARCHIVE"
    [ "$status" -eq 1 ]
    [[ $output == *"holds no VERSION in $PREFIX/"* ]]
}

@test "the build refuses a commit without LICENSE" {
    git -C "$MOD" rm -q LICENSE
    commit_all "no LICENSE"
    run build
    [ "$status" -eq 1 ]
    [[ $output == *"the commit holds no LICENSE"* ]]
}

@test "the check refuses an archive without LICENSE" {
    printf '{}\n' > "$BATS_TEST_TMPDIR/$NAME-release.json"
    git -C "$MOD" archive --format=zip --prefix="$PREFIX/" \
        --add-file="$BATS_TEST_TMPDIR/$NAME-release.json" HEAD -- .claude-plugin hooks server \
        types tsconfig.json VERSION > "$BATS_TEST_TMPDIR/$ARCHIVE"
    run check "$BATS_TEST_TMPDIR/$ARCHIVE"
    [ "$status" -eq 1 ]
    [[ $output == *"holds no LICENSE in $PREFIX/"* ]]
}

@test "the check refuses an archive that lacks a file the app or the helper starts from" {
    git -C "$MOD" rm -q server/page.html
    commit_all "no page"
    build
    run check "$OUT/assets/$ARCHIVE"
    [ "$status" -eq 1 ]
    [[ $output == *"holds no server/page.html"* ]]
}

@test "the check refuses an archive whose plugin.json names no version" {
    printf '{\n  "name": "example"\n}\n' > "$MOD/.claude-plugin/plugin.json"
    commit_all "no plugin version"
    build
    run check "$OUT/assets/$ARCHIVE"
    [ "$status" -eq 1 ]
    [[ $output == *"plugin.json names no version"* ]]
}

@test "the check answers 64 to a wrong call" {
    build
    run bash -c 'cd "$1" && ./ci/release-check --archive "$2" --version 1.2' _ \
        "$MOD" "$OUT/assets/$ARCHIVE"
    [ "$status" -eq 64 ]
    run bash -c 'cd "$1" && ./ci/release-check --version "$2"' _ "$MOD" "$VERSION"
    [ "$status" -eq 64 ]
    run bash -c 'cd "$1" && ./ci/release-check --archive "$2" --version "$3" --extra' _ \
        "$MOD" "$OUT/assets/$ARCHIVE" "$VERSION"
    [ "$status" -eq 64 ]
}

@test "the check refuses a member outside NAME-VERSION/" {
    git -C "$MOD" archive --format=zip --prefix="other/" HEAD -- .claude-plugin \
        > "$BATS_TEST_TMPDIR/$ARCHIVE"
    run check "$BATS_TEST_TMPDIR/$ARCHIVE"
    [ "$status" -eq 1 ]
    [[ $output == *"outside $PREFIX/"* ]]
}

@test "the standard's release-build runs both hooks, twice, and adds SHA256SUMS and the notes" {
    run bash -c 'cd "$1" && .github/standard/bin/release-build --dry-run --out "$2"' _ \
        "$MOD" "$BATS_TEST_TMPDIR/release"
    [ "$status" -eq 0 ]
    [[ $output == *"the two builds are the same, byte for byte"* ]]
    run bash -c 'cd "$1" && find . -type f | LC_ALL=C sort' _ "$BATS_TEST_TMPDIR/release/assets"
    [ "$output" = "$(printf './%s\n' SHA256SUMS "$ARCHIVE")" ]
    (cd "$BATS_TEST_TMPDIR/release/assets" && sha256sum --check --strict --quiet SHA256SUMS)
    grep -q 'The made-up mod.' "$BATS_TEST_TMPDIR/release/notes.md"
}

@test "the standard's release-build stops when the check refuses the archive" {
    write_plugin 1.2.2
    commit_all "an old plugin version"
    run bash -c 'cd "$1" && .github/standard/bin/release-build --dry-run --out "$2"' _ \
        "$MOD" "$BATS_TEST_TMPDIR/release"
    [ "$status" -eq 1 ]
    [[ $output == *"ci/release-check failed"* ]]
}

@test "release-zip lists the members and gives one member's bytes, byte for byte" {
    build
    run "$REPO_ROOT/ci/release-zip" list "$OUT/assets/$ARCHIVE"
    [ "$status" -eq 0 ]
    [[ $output == *"$PREFIX/hooks/register.tsx"* ]]
    [[ $output != *$'\r'* ]]
    "$REPO_ROOT/ci/release-zip" read "$OUT/assets/$ARCHIVE" "$PREFIX/tsconfig.json" > "$BATS_TEST_TMPDIR/read"
    cmp "$BATS_TEST_TMPDIR/read" "$MOD/tsconfig.json"
}

@test "release-zip fails on a member the archive does not hold, on a file that is no zip, and on a wrong call" {
    build
    run "$REPO_ROOT/ci/release-zip" read "$OUT/assets/$ARCHIVE" "$PREFIX/nothing"
    [ "$status" -eq 1 ]
    run "$REPO_ROOT/ci/release-zip" list "$MOD/README.md"
    [ "$status" -eq 1 ]
    run "$REPO_ROOT/ci/release-zip" list
    [ "$status" -eq 64 ]
    run "$REPO_ROOT/ci/release-zip" peek "$OUT/assets/$ARCHIVE"
    [ "$status" -eq 64 ]
}

@test "the check needs no unzip: one that fails on the PATH changes nothing" {
    build
    mkdir -p "$BATS_TEST_TMPDIR/bin"
    printf '#!/bin/sh\necho "unzip: not to be used" >&2\nexit 9\n' > "$BATS_TEST_TMPDIR/bin/unzip"
    chmod +x "$BATS_TEST_TMPDIR/bin/unzip"
    run env PATH="$BATS_TEST_TMPDIR/bin:$PATH" bash -c 'cd "$1" && ./ci/release-check --archive "$2" --version "$3"' _ \
        "$MOD" "$OUT/assets/$ARCHIVE" "$VERSION"
    [ "$status" -eq 0 ]
    [[ $output != *"not to be used"* ]]
}
