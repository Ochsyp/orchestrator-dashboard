# shellcheck shell=bash disable=SC2034 # the sourcing script uses the names.
# The three lines of ci/test-counts as a pull request's text gives them, in one place for the
# script that writes them into the text and the CI check that reads them back (ci/pr-counts).

# The suites in the order the lines come.
count_suites=(Plugin Helper Release)

# Each suite's line, without blanks at either end; "?" stands where the suite printed no count.
# The groups are pass and fail, and on the Plugin line the commit and " plus uncommitted changes".
_n='([0-9]+|\?)'
_on='\(commit ([0-9a-f]+)( plus uncommitted changes)?; no CI job runs them\)'
declare -A count_form=(
    [Plugin]="^Plugin tests: $_n pass, $_n fail $_on$"
    [Helper]="^Helper tests: $_n pass, $_n fail$"
    [Release]="^Release tests: $_n pass, $_n fail$"
)
unset _n _on
