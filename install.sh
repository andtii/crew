#!/usr/bin/env bash
# Installs crew for Claude Code on macOS and Linux: builds it, links it into ~/.local/bin, installs
# the /crew command, and adds the SessionStart/SessionEnd hooks so every session joins the crew.
#   ./install.sh --tags linux,bench [--hub host:4747] [--token secret]
# Run it again after `git pull` to update. Hub, tags and token go in ~/.crew/env, which the hooks read.
set -euo pipefail
tags="" hub="" token=""
while [ $# -gt 0 ]; do
  case "$1" in
    --tags) tags=$2; shift 2;; --hub) hub=$2; shift 2;; --token) token=$2; shift 2;;
    *) echo "usage: $0 [--tags a,b] [--hub host:port] [--token secret]" >&2; exit 2;;
  esac
done
repo=$(cd "$(dirname "$0")" && pwd)

echo "building crew (velt build --release)..."
(cd "$repo" && velt build --release)
mkdir -p ~/.crew/bin ~/.local/bin ~/.claude/commands
cp "$repo/target/velt/crew" ~/.crew/bin/crew
ln -sf ~/.crew/bin/crew ~/.local/bin/crew
cp "$repo/claude/commands/crew.md" ~/.claude/commands/crew.md

# Settings for the hooks (they don't see your shell profile).
touch ~/.crew/env
set_env() { grep -v "^export $1=" ~/.crew/env > ~/.crew/env.tmp || true; echo "export $1=$2" >> ~/.crew/env.tmp; mv ~/.crew/env.tmp ~/.crew/env; }
[ -n "$tags" ] && set_env CREW_TAGS "$tags"
[ -n "$hub" ] && set_env CREW_HUB "$hub"
[ -n "$token" ] && set_env CREW_TOKEN "$token"

python3 - "$HOME/.crew/bin/crew" <<'PY'
import json, os, re, shutil, sys
exe = sys.argv[1]
path = os.path.expanduser("~/.claude/settings.json")
settings = json.load(open(path)) if os.path.exists(path) else {}
hooks = settings.setdefault("hooks", {})
for event, sub, secs in (("SessionStart", "session-start", 10), ("SessionEnd", "session-end", 5)):
    keep = [e for e in hooks.get(event, [])
            if not any(re.search(r"crew\"? " + sub, h.get("command", "")) for h in e.get("hooks", []))]
    cmd = f'. ~/.crew/env 2>/dev/null; "{exe}" {sub}'
    keep.append({"hooks": [{"type": "command", "command": cmd, "timeout": secs}]})
    hooks[event] = keep
if os.path.exists(path):
    shutil.copy(path, path + ".bak")
json.dump(settings, open(path, "w"), indent=2)
print(f"hooks added to {path} (backup: settings.json.bak)")
PY

echo
if (. ~/.crew/env; ~/.crew/bin/crew who >/dev/null && ~/.crew/bin/crew hub-url); then
  echo "hub reachable. New Claude Code sessions join the crew${tags:+ with tags $tags}."
else
  echo "no hub found yet: start one (crew hub) or pass --hub host:4747. Sessions join once it's up."
fi
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) echo "note: add ~/.local/bin to your PATH";; esac
