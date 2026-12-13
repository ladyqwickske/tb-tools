#!/usr/bin/env bash
# Runs a command with ALL its output kept out of the (public) Actions log.
#
# Why: this repository is public, so its logs are public, but the code that
# gets built is private. Compiler, Cython, PyInstaller and Gradle output can
# quote source lines (error snippets, warnings), so none of it is printed.
#
# Usage: quiet-run.sh "<label>" -- <command> [args...]
#
# On failure it only says that it failed and the exit code. If the workflow
# was started with "show error details" (SHOW_ERROR_DETAILS=true), it also
# prints a few lines that are error MESSAGES only -- never code snippets, and
# never anything that mentions the Battle Calculator's formula module (.pyx).
set -u
label="$1"; shift
[ "${1:-}" = "--" ] && shift

log="$(mktemp "${RUNNER_TEMP:-/tmp}/quiet.XXXXXX")"
echo "[$label] running (output withheld: the source code is private)"
rc=0
"$@" >"$log" 2>&1 || rc=$?

if [ "$rc" -eq 0 ]; then
  echo "[$label] OK"
else
  echo "::error::[$label] FAILED (exit $rc). Output withheld; reproduce it on your own machine, or run again with 'show error details' ticked."
  if [ "${SHOW_ERROR_DETAILS:-false}" = "true" ]; then
    echo "[$label] error messages only (no code lines):"
    {
      # Kotlin/Gradle/pip/PyInstaller error MESSAGES; code-snippet lines don't match.
      grep -E '^(e: |FAILURE: |\* What went wrong|Execution failed for task|BUILD FAILED|ERROR: |Build failed|Failed to compile|ModuleNotFoundError|ImportError)' "$log" || true
      # The last line of a Python run is the exception message, never a code line.
      grep -v '^[[:space:]]*$' "$log" | tail -n 1
    } | grep -vi 'formula_core\|\.pyx' | cut -c1-200 | awk '!seen[$0]++' | head -n 25
  fi
fi

# The runner is thrown away after the job; this is belt and braces.
rm -f "$log"
exit "$rc"
