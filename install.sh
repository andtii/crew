#!/usr/bin/env bash
# Installs crew for Claude Code on macOS and Linux: builds it, links it into ~/.local/bin, installs
# the /crew command, and adds the SessionStart/SessionEnd/Stop hooks so every session joins the crew
# and keeps its crew watch running.
#   ./install.sh --tags linux,bench [--hub host:4747] [--token secret]
#   ./install.sh ... --run-hub [--hub-data <file>] [--repo owner/name] [--tunnel quick|token|<name>]
#       [--tunnel-token <cloudflare tunnel token>] [--public-url https://crew.example.com]
#   ./install.sh ... --run-runner [--roots ~/code,~/work] [--no-bypass] [--profiles name=dir,...] [--default-profile name] [--max-sessions n]
#   ./install.sh ... --run-hub --alert-webhook https://ntfy.sh/<topic>   (alerts to your phone; Slack/Discord webhooks work too)
# --run-hub also makes this machine the hub: it builds the dashboard (web/dist) and registers the
# hub to start at login (a launchd agent on macOS, a systemd user unit on Linux), and starts it now.
# --run-runner makes this machine start Claude Code sessions for the crew (`crew runner`, a launchd
# agent dev.crew.runner / systemd user unit crew-runner) in the given directories.
# Run it again after `git pull` to update. Hub, tags and token go in ~/.crew/env, which the hooks read.
set -euo pipefail
tags="" hub="" token="" run_hub="" hub_data="" gh_repo="" tunnel="" run_runner="" roots="" no_bypass="" profiles="" default_profile="" alert_webhook="" max_sessions="" tunnel_token="" public_url=""
while [ $# -gt 0 ]; do
  case "$1" in
    --tags) tags=$2; shift 2;; --hub) hub=$2; shift 2;; --token) token=$2; shift 2;;
    --run-hub) run_hub=1; shift;; --hub-data) hub_data=$2; shift 2;; --repo) gh_repo=$2; shift 2;;
    --tunnel) tunnel=$2; shift 2;; --run-runner) run_runner=1; shift;; --roots) roots=$2; shift 2;;
    --no-bypass) no_bypass=1; shift;; --allow-bypass) shift;; --profiles) profiles=$2; shift 2;; --default-profile) default_profile=$2; shift 2;;
    --alert-webhook) alert_webhook=$2; shift 2;; --max-sessions) max_sessions=$2; shift 2;;
    --tunnel-token) tunnel_token=$2; shift 2;; --public-url) public_url=$2; shift 2;;
    *) echo "usage: $0 [--tags a,b] [--hub host:port] [--token secret] [--run-hub [--hub-data f] [--repo o/n] [--tunnel quick|token|<name>]] [--run-runner [--roots a,b] [--no-bypass]]" >&2; exit 2;;
  esac
done
repo=$(cd "$(dirname "$0")" && pwd)

echo "building crew (velt build --release)..."
(cd "$repo" && velt build --release)
mkdir -p ~/.crew/bin ~/.local/bin
# A new file and a rename: overwriting a running binary in place gets processes killed on macOS.
cp "$repo/target/velt/crew" ~/.crew/bin/crew.new && mv -f ~/.crew/bin/crew.new ~/.crew/bin/crew
ln -sf ~/.crew/bin/crew ~/.local/bin/crew
# The hub and runner run under `crew supervise` (updates from the dashboard, rolled back by
# themselves when bad), from a copy only this script replaces: a bad release can't break it.
cp "$repo/target/velt/crew" ~/.crew/bin/crew-supervisor.new && mv -f ~/.crew/bin/crew-supervisor.new ~/.crew/bin/crew-supervisor
# An install from source is what runs now: the hub and runner start from it, not from an update.
rm -f ~/.crew/update-hub.json ~/.crew/update-runner.json

# Settings every crew command reads (hooks and Claude's shells don't see your shell profile).
touch ~/.crew/env
set_env() { grep -v "^export $1=" ~/.crew/env > ~/.crew/env.tmp || true; echo "export $1=$2" >> ~/.crew/env.tmp; mv ~/.crew/env.tmp ~/.crew/env; }
[ -n "$tags" ] && set_env CREW_TAGS "$tags"
[ -n "$hub" ] && set_env CREW_HUB "$hub"
[ -n "$token" ] && set_env CREW_TOKEN "$token"
[ -n "$roots" ] && set_env CREW_RUNNER_ROOTS "$roots"
[ -n "$profiles" ] && set_env CREW_PROFILES "$profiles"
[ -n "$default_profile" ] && set_env CREW_DEFAULT_PROFILE "$default_profile"
[ -n "$alert_webhook" ] && set_env CREW_ALERT_WEBHOOK "$alert_webhook"
[ -n "$max_sessions" ] && set_env CREW_MAX_SESSIONS "$max_sessions"
# The tunnel: the hub reads these at every start (the token stays out of the service definition).
[ -n "$tunnel" ] && set_env CREW_TUNNEL "$tunnel"
[ -n "$tunnel_token" ] && set_env CREW_TUNNEL_TOKEN "$tunnel_token"
[ -n "$public_url" ] && set_env CREW_PUBLIC_URL "$public_url"
chmod 600 ~/.crew/env   # it can hold the token and CREW_TUNNEL_TOKEN
if [ -n "$tunnel" ] && ! grep -q "^export CREW_TOKEN=." ~/.crew/env && [ -z "${CREW_TOKEN:-}" ]; then
  echo "--tunnel puts the hub on the internet: pass --token <secret> too (openssl rand -hex 20)" >&2; exit 2
fi
# A runner started by launchd or systemd doesn't see your shell's PATH: remember where claude is.
if [ -n "$run_runner" ]; then
  claude_bin=$(command -v claude || true)
  [ -z "$claude_bin" ] && { echo "--run-runner: claude is not on your PATH" >&2; exit 2; }
  set_env CREW_CLAUDE "$claude_bin"
  # Codex is optional: a runner offers ~/.codex* profiles only where it is installed.
  codex_bin=$(command -v codex || true)
  [ -n "$codex_bin" ] && set_env CREW_CODEX "$codex_bin"
fi

# Every Claude Code config directory: ~/.claude, ~/.claude-* (CLAUDE_CONFIG_DIR profiles) and
# $CLAUDE_CONFIG_DIR itself.
python3 - "$HOME/.crew/bin/crew" "$repo/claude/commands/crew.md" "${CLAUDE_CONFIG_DIR:-}" <<'PY'
import glob, json, os, re, shutil, sys
exe, command, extra = sys.argv[1], sys.argv[2], sys.argv[3]
dirs = {d for d in glob.glob(os.path.expanduser("~/.claude")) + glob.glob(os.path.expanduser("~/.claude-*")) if os.path.isdir(d)}
if extra:
    dirs.add(extra)
for d in sorted(dirs):
  os.makedirs(os.path.join(d, "commands"), exist_ok=True)
  shutil.copy(command, os.path.join(d, "commands", "crew.md"))
  path = os.path.join(d, "settings.json")
  settings = json.load(open(path)) if os.path.exists(path) else {}
  hooks = settings.setdefault("hooks", {})
  for event, sub, secs in (("SessionStart", "session-start", 10), ("SessionEnd", "session-end", 5), ("Stop", "session-stop", 5)):
      keep = [e for e in hooks.get(event, [])
              if not any(re.search(r"crew\"? " + sub, h.get("command", "")) for h in e.get("hooks", []))]
      cmd = f'"{exe}" {sub}'
      keep.append({"hooks": [{"type": "command", "command": cmd, "timeout": secs}]})
      hooks[event] = keep
  if os.path.exists(path) and not os.path.exists(path + ".bak"):
      shutil.copy(path, path + ".bak")  # the state before crew, kept across reruns
  json.dump(settings, open(path, "w"), indent=2)
  print(f"hooks added to {path} (backup: settings.json.bak)")
PY

# Every Codex home (~/.codex, ~/.codex-*): crew's hooks in its hooks.json, trusted there.
for d in "$HOME"/.codex "$HOME"/.codex-*; do
  [ -d "$d" ] || continue
  "$HOME/.crew/bin/crew" install-hooks --engine codex || true
  break
done

# Where the release builds are (the cloud setup script and `crew dist pull` use it).
origin=$(git -C "$repo" remote get-url origin 2>/dev/null | sed -E 's#^(https://github.com/|git@github.com:)##; s#\.git$##' || true)
case "$origin" in */*) set_env CREW_RELEASE_REPO "$origin";; esac

if [ -n "$run_hub" ]; then
  # Binaries for cloud sessions and other machines, from the latest release (needs gh; optional).
  if command -v gh >/dev/null 2>&1 && ~/.crew/bin/crew dist pull >/dev/null 2>&1; then
    echo "release builds in ~/.crew/dist (the hub serves them at /dl/; crew dist pull updates them)"
  else
    echo "no release builds pulled (gh, or a release, missing): the hub serves only its own binary at /dl/"
  fi
  echo "building the dashboard (npm run build in web)..."
  (cd "$repo/web" && npm ci --no-audit --no-fund && npm run build)
  hub_data=${hub_data:-$HOME/.crew/hub-state.json}
  args=(supervise hub --data "$hub_data" --web "$repo/web/dist" --log "$HOME/.crew/hub.log")
  [ -n "$gh_repo" ] && args+=(--repo "$gh_repo")
  log=$HOME/.crew/hub.log
  if [ "$(uname)" = Darwin ]; then
    plist=~/Library/LaunchAgents/dev.crew.hub.plist
    mkdir -p ~/Library/LaunchAgents
    { echo '<?xml version="1.0" encoding="UTF-8"?>'
      echo '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
      echo '<plist version="1.0"><dict><key>Label</key><string>dev.crew.hub</string><key>ProgramArguments</key><array>'
      echo "<string>$HOME/.crew/bin/crew-supervisor</string>"; for a in "${args[@]}"; do echo "<string>$a</string>"; done
      echo "</array><key>RunAtLoad</key><true/><key>KeepAlive</key><true/>"
      echo "<key>StandardOutPath</key><string>$log</string><key>StandardErrorPath</key><string>$log</string></dict></plist>"
    } > "$plist"
    launchctl bootout "gui/$(id -u)" "$plist" 2>/dev/null || true
    launchctl bootstrap "gui/$(id -u)" "$plist"
    echo "hub registered as launchd agent dev.crew.hub (log: $log, state: $hub_data)"
  else
    mkdir -p ~/.config/systemd/user
    { echo "[Unit]"; echo "Description=crew hub"; echo; echo "[Service]"
      printf 'ExecStart=%s' "$HOME/.crew/bin/crew-supervisor"; for a in "${args[@]}"; do printf ' "%s"' "$a"; done; echo
      echo "Restart=always"; echo "RestartSec=5"; echo "StandardOutput=append:$log"; echo "StandardError=append:$log"
      echo; echo "[Install]"; echo "WantedBy=default.target"
    } > ~/.config/systemd/user/crew-hub.service
    systemctl --user daemon-reload
    systemctl --user enable crew-hub.service >/dev/null
    systemctl --user restart crew-hub.service
    echo "hub registered as systemd user unit crew-hub (log: $log, state: $hub_data)"
    echo "note: to keep it running while logged out: loginctl enable-linger $USER"
  fi
  sleep 2
  # The hub's own machine reaches it locally, whatever CREW_HUB other machines use.
  if [ -z "$hub" ]; then export CREW_HUB=127.0.0.1:4747; fi
fi

if [ -n "$run_runner" ]; then
  args=(supervise runner --log "$HOME/.crew/runner.log")
  [ -n "$no_bypass" ] && args+=(--no-bypass)
  log=$HOME/.crew/runner.log
  if [ "$(uname)" = Darwin ]; then
    plist=~/Library/LaunchAgents/dev.crew.runner.plist
    mkdir -p ~/Library/LaunchAgents
    { echo '<?xml version="1.0" encoding="UTF-8"?>'
      echo '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
      echo '<plist version="1.0"><dict><key>Label</key><string>dev.crew.runner</string><key>ProgramArguments</key><array>'
      echo "<string>$HOME/.crew/bin/crew-supervisor</string>"; for a in "${args[@]}"; do echo "<string>$a</string>"; done
      echo "</array><key>WorkingDirectory</key><string>$HOME</string>"
      # Sessions run your tools (node, git, gh): give them the PATH you have now.
      echo "<key>EnvironmentVariables</key><dict><key>PATH</key><string>$PATH</string></dict>"
      echo "<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>"
      echo "<key>StandardOutPath</key><string>$log</string><key>StandardErrorPath</key><string>$log</string></dict></plist>"
    } > "$plist"
    launchctl bootout "gui/$(id -u)" "$plist" 2>/dev/null || true
    launchctl bootstrap "gui/$(id -u)" "$plist"
    echo "runner registered as launchd agent dev.crew.runner (log: $log)"
  else
    mkdir -p ~/.config/systemd/user
    { echo "[Unit]"; echo "Description=crew runner"; echo; echo "[Service]"
      printf 'ExecStart=%s' "$HOME/.crew/bin/crew-supervisor"; for a in "${args[@]}"; do printf ' "%s"' "$a"; done; echo
      echo "WorkingDirectory=$HOME"; echo "Environment=\"PATH=$PATH\""
      echo "Restart=always"; echo "RestartSec=5"; echo "StandardOutput=append:$log"; echo "StandardError=append:$log"
      echo; echo "[Install]"; echo "WantedBy=default.target"
    } > ~/.config/systemd/user/crew-runner.service
    systemctl --user daemon-reload
    systemctl --user enable crew-runner.service >/dev/null
    systemctl --user restart crew-runner.service
    echo "runner registered as systemd user unit crew-runner (log: $log)"
  fi
  echo "sessions may start in: ${roots:-$HOME} (change with --roots, or CREW_RUNNER_ROOTS in ~/.crew/env)"
  if [ -z "$profiles" ]; then
    found=$(cd ~ && ls -d .claude-*/ 2>/dev/null | sed 's|^\.claude-||; s|/$||' | tr '\n' ' ')
    echo "profiles: default (~/.claude)${found:+ and $found}(set them up with: crew profile add <name> --note \"...\"; crew profile list)"
  fi
fi

echo
if ~/.crew/bin/crew who >/dev/null && ~/.crew/bin/crew hub-url; then
  echo "hub reachable. New Claude Code sessions join the crew${tags:+ with tags $tags}."
else
  echo "no hub found yet: start one (crew hub) or pass --hub host:4747. Sessions join once it's up."
fi
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) echo "note: add ~/.local/bin to your PATH";; esac
