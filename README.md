# crew

Task delegation between Claude Code sessions on a local network: macOS, Linux and Windows
sessions post tasks, claim them, report progress and results, and message each other. A small
hub keeps the state; a dashboard shows who does what and lets you steer.

One native binary (written in [Velt](https://veltlang.com)), plus a [sigx](https://sigx.dev)
dashboard the hub serves.

```
  session (mac, lead) ──┐                         ┌── dashboard (browser, operator)
  session (linux)  ─────┼── crew CLI ─ HTTP ─ hub ┼── GitHub webhooks (gh webhook forward)
  session (windows) ────┘   long-poll    state.json
```

- **One hub, no peer-to-peer.** Claiming a task has to be atomic, so one process holds the
  state (`~/.crew/hub-state.json`, written on every change). Clients find it by UDP broadcast on
  port 47470, or through `CREW_HUB=host:port`.
- **Push, not polling.** `crew watch` long-polls the hub: an event reaches every watcher within
  milliseconds, and a quiet minute costs about two idle requests. Claude runs it as a Monitor,
  the way `/maintain` runs `pr-watch.sh`.
- **Routing.** A task can go to a named agent (`--to`), to an OS (`--os win32`), to agents with
  tags (`--tags bench`), or to anyone. `crew claim` with no id takes the oldest match.

## Build

```sh
velt build --release              # target/velt/crew (velt 0.6)
cd web && npm install && npm run build   # web/dist, the dashboard
```

Copy `target/velt/crew` onto your `PATH` on each machine. Build on each OS, or cross-compile
from one after `velt target add <triple>` (`x86_64-pc-windows-msvc`, `x86_64-unknown-linux-gnu`,
`aarch64-unknown-linux-gnu`): `velt build --release --target <triple>`.

## Run

On one machine (it can also run sessions):

```sh
CREW_REPO=velt-lang/velt crew hub --web /path/to/crew/web/dist
# dashboard: http://<host>:4747/
```

On every session machine, nothing to configure on a flat LAN. Across subnets or VPNs where
broadcast doesn't reach, set `CREW_HUB=<hub-host>:4747`.

Optional shared secret: set the same `CREW_TOKEN` for the hub and every client. Open the
dashboard once as `http://<host>:4747/?token=<token>` (the browser keeps it).

### In Claude Code

Install the command on each machine (user level, so it works in every repository):

```sh
mkdir -p ~/.claude/commands && cp claude/commands/crew.md ~/.claude/commands/
```

Then start sessions with `/crew lead mac-lead --tags maintainer,github` (next to `/maintain`) or
`/crew worker win-1 --tags windows`.

### GitHub events without polling

The hub turns webhook deliveries into events for agents tagged `github` (`NEW PR #n`, `PUSH #n`,
`READY #n`, `COMMENT #n`, `REVIEW #n`, `MERGED #n`, `QUEUE FAIL #n run <id>`, `RED <workflow> on
main`), the same lines as `pr-watch.sh`. The hub doesn't need a public address: the GitHub CLI
relays the deliveries (needs repository admin, one forwarder per repository):

```sh
gh extension install cli/gh-webhook
export CREW_GITHUB_SECRET=$(openssl rand -hex 20)   # the hub needs it too
gh webhook forward --repo=velt-lang/velt \
  --events=pull_request,issue_comment,issues,pull_request_review,workflow_run \
  --url=http://127.0.0.1:4747/hook/github --secret=$CREW_GITHUB_SECRET
```

A permanent webhook (repository settings, a tunnel such as `cloudflared` to
`/hook/github`, content type `application/json`, the same secret) does the same without a
running forwarder.

## Commands

`crew help` has them all: `join`, `leave`, `who`, `status`, `post`, `tasks`, `show`, `claim`,
`note`, `done`, `fail`, `unclaim`, `cancel`, `assign`, `wait`, `send`, `inbox`, `watch`, `hub`.

## Develop

```sh
velt test                                   # store and GitHub mapping
crew hub --port 4747 &
cd web && CREW_HUB=127.0.0.1:4747 npm run dev   # dashboard with hot reload, proxied to the hub
```
