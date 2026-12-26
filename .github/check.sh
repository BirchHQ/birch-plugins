#!/bin/sh
# What can be known of the plugins without a session of an agent. Run it before every commit: .github/check.sh
# CLAUDE names the Claude Code to ask, `claude` on the PATH otherwise; without one the text alone is checked, and it says so.
cd "$(dirname "$0")/.." || exit 2
bad=0
fault() { echo "$1" >&2; bad=1; }

# Claude Code follows `$` into another function only by its declaration. A module that hands `$` to a constant does not load,
# the plugin is not there, and nobody is told: `export function read($)`, never `export const read = $ => …`.
modules=$(find claude-code claude-control -path '*/hooks/*.js' | sort)
constants=$(grep -nE '(const|let|var)[[:space:]]+[A-Za-z_$][A-Za-z0-9_$]*[[:space:]]*=[[:space:]]*(async[[:space:]]*)?(function[^(]*)?(\([[:space:]]*)?\$[[:space:]]*(,|\)|=>)' $modules)
[ -z "$constants" ] || fault "takes \$ and is no function declaration:
$constants"
exports=$(grep -nE '^[[:space:]]*export' $modules | grep -vE ':export (async )?function [A-Za-z]' | grep -vE '/link\.js:[0-9]+:export const link = null$')
[ -z "$exports" ] || fault "exported and no function declaration:
$exports"

# Both plugins of remote control judge by the same rules, and are linked in the same way.
for file in policy.js link.js; do
  cmp "claude-control/remote/hooks/$file" "claude-control/gate/hooks/$file" || bad=1
done

claude=${CLAUDE:-$(command -v claude)}
if [ -n "$claude" ]; then
  for plugin in claude-code claude-control/remote claude-control/gate; do
    said=$("$claude" plugin validate --strict "$plugin" 2>&1 < /dev/null) || fault "$plugin: $said"
  done
else
  echo "no Claude Code here: checked by the text alone"
fi
[ "$bad" = 0 ] && echo "no fault found"
exit "$bad"
