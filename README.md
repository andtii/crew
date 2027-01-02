# crew

Task delegation between Claude Code (and OpenAI Codex) sessions on a local network: macOS, Linux and Windows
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
- **Sessions on demand.** A machine that runs `crew runner` starts Claude Code sessions when a
  coordinator (or you, from the dashboard) asks: `crew spawn`, then `crew say` / `interrupt` /
  `stop`, with every turn coming back as an event.
- **Anywhere.** `crew hub --tunnel` puts the hub behind a Cloudflare Tunnel, so the dashboard and
  machines outside the LAN reach it over HTTPS.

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

Or let the install script set it up to start at login and stay up (see below): `--run-hub`
(`-RunHub` on Windows) builds the dashboard, registers the hub (a scheduled task `crew-hub` on
Windows, a launchd agent `dev.crew.hub` on macOS, a systemd user unit `crew-hub` on Linux) and
starts it. `--hub-data <file>` / `-HubData` moves the state file (default
`~/.crew/hub-state.json`), `--repo` / `-Repo` names the GitHub repository for webhook events. The
hub logs to `~/.crew/hub.log`.

On every session machine, nothing to configure on a flat LAN. Across subnets or VPNs where
broadcast doesn't reach, set `CREW_HUB=<hub-host>:4747`.

Optional shared secret: set the same `CREW_TOKEN` for the hub and every client. Open the
dashboard once as `http://<host>:4747/?token=<token>` (the browser keeps it).

### Every Claude session joins automatically

The install scripts build crew, put it on your `PATH`, install the `/crew` command and add three
Claude Code hooks to `~/.claude/settings.json` (other hooks are kept; a backup is written):

```sh
./install.sh --tags linux,bench [--hub <hub-host>:4747] [--token <secret>]           # macOS, Linux
pwsh -File install.ps1 -Tags windows,maintainer,github [-Hub <hub-host>:4747] [-Token <secret>]  # Windows
```

- **SessionStart** runs `crew session-start`. It joins the session as `<host>-<first 4 chars of the
  session id>`, so several sessions in one checkout are separate agents, and gives Claude the crew guide as context: start `crew watch` as a Monitor,
  keep the status current, how to delegate and take tasks. It runs again after `/compact` and on resume, so
  the guide survives compaction. With no hub up, it prints one line and gets out of the way.
- **SessionEnd** runs `crew session-end`: the session leaves, and the tasks it held go back to open.
- **Stop** runs `crew session-stop` whenever Claude is about to stop. Claude Code's Monitor runs a
  command for 30 minutes at most, so `crew watch` ends after 29 with a `WATCH ENDED` line and has
  to be started again. If this session's watch has stopped (it ended, or was killed), the hook
  sends Claude back once to start it again. A session that never ran a watch isn't asked to, and
  the dashboard shows a stopped watch as "watch stopped" rather than gone. One watch runs per
  session: a newer one (say after a hub restart the old one survived) makes the old one stop with
  `WATCH REPLACED`, so no event arrives twice. Watch lines end with their time in UTC.
- A session crew started that sits idle doesn't read its watch until it gets a turn: an answer to
  its question (`crew answer`, or decided when nobody answered) or a message sent to it by name
  gives it one, as `crew say` does. Broadcasts don't. Your own answer always comes as a turn, also
  to a busy session and to a cloud session crew started: what a session hears on its watch is an
  event, which its safety check doesn't take for your word.
- A cloud session is the exception: crew reaches it only with `claude -p --cloud`, and Claude Code
  tells the session that a message sent so is no approval of yours. It works on with your answer, but
  a step its safety check refused needs your word on its own page on claude.ai. After you answer,
  the dashboard says so, with a button that copies your answer and opens that page.
- A session that is done should be stopped (`crew stop`), one in the cloud too: it wakes every half
  hour for its watch, and that uses its subscription. Whoever started it is reminded: of one on a
  machine that waits for 15 minutes, of a cloud session whose task has been finished for half an hour
  with no other, or that has said nothing new about its work for an hour. One that waits for a review
  can stay (`crew todo done` puts it off for four hours). After four hours the
  dashboard tells you as well. Crew doesn't stop it by itself: its work may not be pushed yet.
- A session's safety check rightly refuses "the operator said yes" from another agent. So your
  answer can go to it from you: `crew ask "May it run the release?" "Yes" "No" --for s12` asks you,
  and the hub gives s12 your answer as a turn of its own. On the dashboard, a question that names
  other sessions (`s12`) has a tick for each: tick those that should hear it from you too.
- A session whose question turned out wrong takes it back: `crew withdraw <id> "<why>"` (its
  project's coordinator can too). It leaves your list, and stands struck through, with the reason,
  under what was decided recently.

Sessions started before the install need nothing either: every `crew` command finds its session
from `CLAUDE_CODE_SESSION_ID`, which Claude Code sets in its shells, and registers it on first use.
Tell such a session to run `crew watch` as a Monitor (and read `/crew`).

Settings live in `~/.crew/env` (`CREW_HUB`, `CREW_TAGS`, `CREW_TOKEN`), which every crew command
reads; the environment overrides it. The scripts install into every Claude Code config directory
(`~/.claude`, `~/.claude-*`, `$CLAUDE_CONFIG_DIR`). Tags come from `CREW_TAGS`, the machine's set (`github` makes a session receive GitHub events:
give it to the maintainer's machine only). `CREW_NAME` overrides the name, `CREW_DISABLE=1` keeps
a session out. Run the script again after `git pull` to update.

### GitHub events without polling

The hub turns webhook deliveries into events for agents tagged `github` (`NEW PR #n`, `PUSH #n`,
`READY #n`, `COMMENT #n`, `REVIEW #n`, `MERGED #n`, `QUEUE FAIL #n run <id>`, `RED <workflow> on
main`), the same lines as `pr-watch.sh`. The hub doesn't need a public address: the GitHub CLI
relays the deliveries (needs repository admin, one forwarder per repository):

```sh
gh extension install cli/gh-webhook
export CREW_GITHUB_SECRET=$(openssl rand -hex 20)   # the hub needs it too
gh webhook forward --repo=velt-lang/velt \
  --events=pull_request,issue_comment,issues,pull_request_review,pull_request_review_comment,workflow_run \
  --url=http://127.0.0.1:4747/hook/github --secret=$CREW_GITHUB_SECRET
```

A permanent webhook (repository settings, a tunnel such as `cloudflared` to
`/hook/github`, content type `application/json`, the same secret) does the same without a
running forwarder.

On a public repository anyone can write. What people outside it write (GitHub's author association
is not owner, member or collaborator) isn't passed on: the agents hear that something came and from
whom, without its text, and such a comment, review or branch name changes nothing in the ledger or a
task. An issue somebody with rights labels for the crew is passed on in full. Apps installed on the
repository count as inside.

### The PR ledger: what is due, remembered

A webhook line is easy to miss: a busy session, a summarized context, a rate-limit pause. So the
hub also keeps a ledger of the open PRs (`crew hub --repo owner/name`): for each, the last push
and the last verdict, an issue comment whose last line is exactly `Verdict: APPROVE` or
`Verdict: CHANGES NEEDED`.

```sh
crew prs --due        # what needs action, oldest first
#  #3605  RE-REVIEW DUE  17h  CHANGES NEEDED by rev 18h ago  opt: heap_sroa ...
#  #3391  APPROVED, NOT LANDED  20h  APPROVE by rev 20h ago  sema: a catch handler ...
crew prs              # every open PR; --sync reads them from GitHub now
crew pr mark 3391 "train-1124-0954"     # someone has it: no more reminders for it
crew pr unmark 3391
```

| Status | When |
|---|---|
| `REVIEW DUE` | no verdict yet (drafts are `DRAFT`) |
| `RE-REVIEW DUE` | CHANGES NEEDED, and pushed since (said at once on `crew watch`) |
| `WAITING AUTHOR` | CHANGES NEEDED, nothing pushed since |
| `APPROVED, NOT LANDED` | APPROVE, nothing pushed since; due until someone marks it |
| `APPROVED, STALE` | APPROVE, but pushed since |

- Sessions tagged `maintainer` get a `DUE` line every `CREW_PR_REMIND_HOURS` (2) listing what has
  been due for `CREW_PR_DUE_HOURS` (1), e.g. `DUE re-review #3605 (pushed 17h ago); approved
  unlanded #3391 (no mark, 20h)`, until it is reviewed, marked or merged.
- Missed deliveries (the forwarder's machine restarted) don't leave gaps: at start and every
  `CREW_PR_SYNC_HOURS` (1) the hub reads the open PRs and their last 30 comments with one GraphQL
  query per 50 PRs, through `gh` on its machine, unless fewer than `CREW_PR_SYNC_MIN` (500) points
  are left this hour.
- The dashboard's Pull requests page (one per project) lists the due ones, the newest first, then
  the rest folded away; the age of a due one turns red past a day.

## Sessions crew starts by itself

Run a runner on each machine that should take sessions (your Mac, say):

```sh
crew runner --root ~/code,~/work            # or: ./install.sh --run-runner --roots ~/code,~/work
```

It long-polls the hub for commands and runs each session as
`claude -p --input-format stream-json --output-format stream-json`, the headless protocol the
Claude Agent SDK speaks: the same frames [`@sigx/ai-agent-claude-code`](https://github.com/signalxjs/ai/tree/main/packages/ai-agent-claude-code)
maps, condensed to a transcript (assistant text, tool calls and results, turn results with
cost). The process handling follows `@sigx/ai-agent-node`: the process tree is killed on stop
(`taskkill /T` on Windows), and on Windows an npm `claude.cmd` is run through `cmd.exe`. It stays
in Velt so crew remains one native binary with no Node on the machines.

```sh
crew runners                                   # who can start sessions
crew spawn "Fix the flaky test in crates/x; open a PR" --on mac --dir ~/code/velt
crew sessions                                  # s1 working on mac as mac-s1 ...
crew log s1 --follow                           # transcript until it waits for input
crew say s1 "Also add a regression test"       # its next turn (an ended session resumes)
crew name s1 "flaky test in x"                 # what lists call it; a successor keeps the name
crew interrupt s1 / crew stop s1               # stop: it ends the step it is in (killed after 15 s)
crew kill s1                                   # now: its whole process tree
```

- A session joins the crew as `<runner>-s<n>` (the runner sets `CREW_NAME`), so tasks and
  messages reach it like any agent. Whoever spawned it gets `SESSION IDLE` (with its last reply)
  and `SESSION ENDED` lines on `crew watch`: a coordinator session spawns workers, hears back,
  and steers them without a human. A turn that Claude Code starts by itself (a background job
  ended, its watch printed something) shows as `working` and counts as a turn, but ends without
  a `SESSION IDLE`, unless somebody said something to the session meanwhile.
- `--dir` must be inside one of the runner's `--root`s (default: your home directory; symlinks
  are resolved first). `--mode` is Claude Code's permission mode, `bypassPermissions` by
  default: headless sessions can't answer permission prompts, so in a stricter mode a tool the
  mode doesn't allow is refused and the session stalls (in `acceptEdits`, at its first shell
  command). A runner started with `--no-bypass` (or `CREW_NO_BYPASS=1`) refuses
  `bypassPermissions` and runs `auto` by default. Anyone with `CREW_TOKEN` can start sessions
  that run commands on your runners, so keep the token as safe as an SSH key.
- The spawner, the session itself, the coordinator, members tagged `trusted` (or `maintainer`;
  not cloud ones) and the operator can say, interrupt, stop or relieve a session. Tag your own
  machines `trusted` (`CREW_TAGS=mac,trusted`) to control every session from them. Sessions and their
  last 400 transcript lines are kept in the hub state; a runner that restarts reports its
  sessions lost, and `crew say` resumes them (`claude --resume`).
- The dashboard has a Sessions panel: start a session on a runner (and profile), follow its
  transcript, talk to it, interrupt or stop it.
- The runner finds `claude` on `PATH` (`--claude <path>` or `CREW_CLAUDE` otherwise; the install
  script records it, since launchd and systemd don't see your shell's `PATH`).

### Room on the machines

Every runner samples its machine every 30 s and reports it: CPU (load and busy %), memory,
disk where its sessions work, and how much memory its sessions take (their whole process trees).
From that it estimates how many more sessions fit: the memory left after a reserve (10%, at
least 1 GiB) over what a session takes there (700 MiB until it has measured one), and half a
core of free CPU each, capped by `crew runner --max-sessions <n>` (or `CREW_MAX_SESSIONS`).

```sh
crew machines
#  mac  darwin@mac.local: 10 cores, load 3.2, cpu 31% · mem 9.9G free of 32G · disk 120G free · 3 session(s) (1.8G) of max 8 · room ~5
```

`crew spawn` refuses a machine with no room (`--force` overrides) and `--profile any` skips it,
so a coordinator spreads work where it fits. Linux reads `/proc`; macOS asks `sysctl`,
`memory_pressure` and `ps`; Windows asks CIM through PowerShell. The dashboard shows a bar per
reading.

### Several subscriptions on one machine: profiles

Claude Code keeps a login per config directory (`CLAUDE_CONFIG_DIR`), so one machine can hold
several subscriptions. Set them up once on each machine; the runner offers them to the crew and a
coordinator picks from the list.

On the machine:

```sh
crew profile add work --note "Max plan: heavy work" --default   # ~/.claude-work
CLAUDE_CONFIG_DIR=~/.claude-work claude                           # /login with that subscription, once
crew profile add spare --note "Pro plan: small jobs"
CLAUDE_CONFIG_DIR=~/.claude-spare claude                          # /login
crew profile add ~/claude-configs/acme --note "Acme Max: team work"   # a config dir you already use
crew profile add client /Volumes/work/claude-client                    # ... under a name you choose
crew profile add --all     # every ~/.claude* directory not on the list yet
crew profile list          # this machine's profiles and who each is logged in as
crew profile note|rm|default <name> ...
```

An existing directory is used where it is, logged in or not; it is named after the directory
(`~/.claude-x` is `x`) unless you name it. The list lives in `~/.crew/profiles.json`. Without one the
runner offers what it finds: `~/.claude` as `default`, each `~/.claude-<name>` as `<name>`. It
reads the list again on every poll, so a new profile or a fresh `/login` reaches the crew within
half a minute, no restart.

From anywhere on the crew (a coordinator session, you):

```sh
crew profiles
#  mac/work [max]  ready  five_hour 42% (resets 11-23 17:00Z (in 3h)) · seven_day 61% (...) · seven_day_fable 30% · 4m ago  1 running  me@example.com (Personal)  Max plan: heavy work
#  mac/spare  limited until 11-23 17:00Z (in 3h)  five_hour 100% ...  0 running  me@example.com (Pro)  Pro plan: small jobs
#  box/team   ready  usage unknown (crew profiles --refresh)  0 running  me@acme.com (Acme)
crew profiles --refresh                        # check every profile now (free)

crew spawn "..." --on mac --profile work      # that subscription
crew spawn "..." --profile any                 # the ready profile with the most usage left
crew spawn "..." --os linux --profile any      # ... among the Linux machines
```

- Usage left, the way [agentic](https://github.com/andtii/agentic) reads it: the runner starts
  Claude Code under each logged-in profile without prompting it and asks `get_usage` on its
  control channel (the Agent SDK's usage call, what `/usage` shows): the plan (pro, max, ...),
  the five-hour window, the weekly window, the per-model weeks and extra usage, each with its
  reset time. No model call, nothing saved, no cost, about half a second. Runners do it every
  10 minutes by themselves; `crew profiles --refresh` (the dashboard's "Check usage") does it now.
  Between checks, running sessions keep their profile current from the rate-limit reports
  Claude Code streams with every request. The age of each reading is shown. A login without
  plan limits (an API key) says so instead.
- `--profile any` picks by the fullest window (unknown counts as half full) and then by how many
  sessions run there, so work goes where the most is left.
- A profile is `ready`, `limited` (it hit its usage limit; until it resets, from Claude Code's own
  rate-limit report, else for an hour), `logged out`, or `runner down`. Spawning on one that isn't
  ready is refused with the reason; `any` skips them, and among the rest takes the one with the
  most usage left and the fewest sessions running (a full machine only with `--force`).
  A whole usage reading below the limit (the runner checks every 10 minutes) takes the `limited`
  mark off by itself, say after the counters were reset; `crew profile clear <name>` does it at
  once, and `--force` starts a session on a limited profile anyway.
- `crew usage policy --profiles claude2` limits crew to those profiles (`any`, handovers, spawns;
  `--force` overrides for one spawn); `--profiles all` lifts it. `crew usage policy --owner on`
  says the owner manages usage: `USAGE LOW` goes to the coordinator only, as information, no
  session is asked to wind down for usage, and a handover keeps its own profile however full.
- Signed in or not is what `claude auth status` says, asked with every usage check: the account
  Claude Code keeps in `.claude.json` stays after a login lapses. `crew profiles` shows when a
  login runs out within a week.

#### Signing a profile in again, from anywhere

```sh
crew profile login mac/spare          # the runner starts `claude auth login`, opening no browser
#  Sign in mac/spare (l1):
#    1. Open this link on any device and sign in with the account for spare:
#       https://claude.ai/oauth/authorize?...
#    2. claude.ai then shows a code. Send it to the runner:
#       crew profile code l1 <code>
crew profile code l1 'xl2j...#MM_1...'  # the runner types it in and checks: "mac/spare is signed in as ..."
```

The dashboard's profile rows have a **Sign in** button doing the same, with a box for the code.
The runner puts `open`/`xdg-open` stand-ins that open nothing first on the login's `PATH`, so no
browser pops up on its machine (whose own browser would finish through localhost and never show
the code); it waits 15 minutes for the code. Whoever asked hears `LOGIN` lines on `crew watch`.
- When a session hits the limit, its spawner also gets `SESSION LIMIT s<n> on profile work …`
  on its watch, so a coordinator can carry the work on with `--profile any`.
- Without `--profile`, a session runs under the machine's default (`crew profile default`,
  `--default-profile`, else `default`). A resumed session stays on its profile: its transcript
  lives in that profile's directory.
- `crew runner --profiles work=/a,spare=/b` (or `CREW_PROFILES`) offers exactly those, for one
  runner, e.g. in a service definition.
- The account shown is what Claude Code records in the profile's `.claude.json`; it stays on
  your hub. Interactive sessions report their profile too (from `CLAUDE_CONFIG_DIR`), and the
  install scripts add the crew hooks to every profile's `settings.json`.
- The dashboard lists every profile with its state and a usage bar per window, and its start
  form offers "any ready profile (most usage left)".

### Handoff: work that outlives a subscription

**Crew moves its own sessions first.** When a limit every model shares (five hours, a week) is 98% used, a
Claude Code session crew started on that subscription moves to another one on its machine: when its
turn ends it stops, and it resumes there with its whole conversation, its name, its tasks and its
sessions. It takes the ready subscription with the most left, on another account, that the project
may use. A session the limit already stopped moves the same way and carries on; with nowhere to go
it waits, and carries on by itself when its limit resets. Its background jobs and monitors end when
it moves, which the `USAGE LOW` lines at 80, 90 and 95% say in time.

- `crew usage policy --at 95`, or Fleet > Subscriptions on the dashboard, sets another percentage;
  `--owner on` (the tick there) switches all of this off.
- `crew switch s12 --profile spare` moves one now, or when its turn ends.
- Cloud sessions stay on their account: their coordinator is told which they are, to start the
  work again on another subscription. Codex sessions and ones you started yourself stay too.
- For 15 minutes after a window started over, a reading far above it counts only when the next one
  says the same: an old one can come in late, and would move sessions for nothing.
- The runner must be from this version on. Under an older one sessions hand over, as below.

Any session crew started (a worker or a coordinator) can outlive its subscription another way too: it winds down
safely, writes handoff notes, and a fresh session on another subscription starts from them and
carries on. When one of a profile's windows crosses 80, 90 and 95%, every session running on it
gets a `USAGE LOW` line on its watch (`crew usage` shows its own numbers any time); at 95% the
sessions crew can't move are also asked to wind down, once each (`CREW_AUTO_HANDOFF=0` on the hub: only told).

Winding down means: start nothing new, finish or undo the step in progress, commit work in
progress to the branch and push it, write notes for a successor that knows nothing else (goal,
done, left in order, decisions, open questions, how to verify, branch and paths), then:

```sh
crew handoff --brief-file notes.md --profile any     # or --profile <name>, --on <runner>
# handed over to mac-s7 (s7 on mac/spare): 3 session(s) [s4, s5, s6], 2 task(s) [#12, #13]
# this session stops now.
```

- The successor starts on another profile (`any`: the ready one with the most usage left, never
  the one running out) in the same directory, mode and model, with a summary of what it inherits
  and the notes. It is told to start `crew watch`, check the branch and working tree against the
  notes, and hand over the same way when its turn comes, so the work goes on as long as some
  subscription has room.
- It inherits everything: the tasks the session held (still claimed, now by the successor), the
  tasks it posted, the sessions it started, and whoever started it, who hears from the successor
  now. Everyone sees a `HANDOFF` line.
- The old session then stops. `--keep` leaves it running; a person's own (interactive) session is
  never stopped, it just hands its work over.
- Every handoff is kept with its notes: `crew handoffs`, `crew handoffs show <id>`, and in the
  dashboard under the successor ("continues s3", the notes it started from).

Asking for it, from a coordinator or you:

```sh
crew relieve s4 "the 5h window is nearly out"   # it winds down and hands over itself
crew relieve s4 --now                           # crew hands over for it, from its transcript
```

`--now` is for a session that can't do it itself: at its usage limit, quiet for 20 minutes, or
ended. crew then writes the notes from the end of its transcript, what it held and where it
worked (the successor is told to check git there first), and kills it. A plain `relieve` of such a
session does the same. The dashboard has Relieve and Hand over now buttons.

### Projects: several repositories on one hub

One hub can serve several projects. Each has its own sessions, tasks, messages, questions,
memories and coordinator; the machines, the subscriptions and the `owner` memory are shared. A hub
without projects works as one crew, as before.

```sh
crew project add velt --name Velt --repo velt-lang/velt --dirs 'C:\Dev\velt,/Users/me/dev/velt'
crew project add elmhood --name Elmhood --repo me/elmhood --dirs 'C:\Dev\elmhood'
crew project                          # the projects, and which one you are in
```

A hub that already has work on it can sort itself: `crew project setup` shows which projects crew
sees in the repositories, folders and memories, and `--yes` makes them. The dashboard's Setup page
(No project in the sidebar) shows the same and lets you change it first. No session stops.

- **The first project takes over everything the hub has**: sessions, tasks, memories, the
  coordinator's setup, messages not read yet. Your own sessions in a folder it doesn't name stay
  out. A later project takes what works in its folders or repository, but never another project's
  coordinator. Move the rest by hand: `crew project move s630 elmhood` (with the sessions it
  started and their tasks), `crew memory move velt/elmhood elmhood/crew`, and
  `crew coordinator set s630` for a session that leads a project without having the role.
- **Where a session belongs**: a spawned session works in its starter's project (`--in <id>` from
  you or your own session); one you start yourself gets the project whose folder it is in, else it
  is in none and only hears what is sent to it or to everyone until `crew project use <id>`.
- **Messages stay in their project**: `all`, `tag:`, `machine:` and `coordinator` mean the sender's
  project; a name in another project is refused. Coordinators reach each other with
  `crew send elmhood:coordinator "..."`, marked with where it came from. `--between` says whether
  they may: `coordinators` (the default), `ask` (each message waits for your yes, as a question on
  the dashboard) or `none`. The stricter of the two projects holds.
  A session in no project may write to a coordinator (your own do), and that coordinator can answer
  it by name for two days.
- **Two projects on one piece of work**: `crew joint add framework cloud-1a2b cloud-3c4d` puts
  sessions in a group whose members write to each other by name, across their projects. Each
  coordinator adds only sessions of its own project, and takes them out with `crew joint drop`.
  Only messages are shared. The dashboard's Messages lists the groups, and you can end one there.
  A project with `--between none` is in no group; with `ask`, only you add its sessions.
- **Memories** are per project: `crew memory crew` is your own project's, `crew memory velt/crew`
  another's to read. Sessions write only their own project's; only you change the shared ones.
  A coordinator that hands over is asked to clean them first: the hub names the pull requests and
  tasks in them that are no longer open, and it takes out what is over; when it couldn't, its
  successor does. `crew memory undo crew`, or the dashboard, brings the text before back.
  `crew memory copy velt/crew sigx` gives another project a copy to edit down; `crew project add
  sigx --from velt` starts one with all of them.
- **GitHub**: webhook events go to the project whose repository they are about. The PR ledger
  follows the hub's repository (`crew hub --repo`) and every project's; its reminders go to that
  project's coordinator. `--prs quiet` keeps reading without reminders, `--prs off` stops.
- **Several repositories in one project**: for repositories that belong together, one coordinator,
  one task list and one page with all their pull requests:

  ```sh
  crew project add shop --repo acme/core --repos router,docs=quiet   # acme/router and acme/docs
  crew project set shop --repos store=quiet --drop-repos docs        # later
  ```

  `--repo` is the main one. Each of the others is followed `on` (the coordinator is reminded),
  `quiet` (listed only) or `off`. Numbers repeat between
  repositories, so another one's are written with its name: `router#12` in statuses, tasks,
  messages, reminders and `crew pr mark router#12 "..."`; `#12` alone is the main one's. A
  repository belongs to one project only.
- **Where the repositories are**: each machine's runner looks under its `--root` (default: the home
  folder) and recognises a checkout by the address of its remotes, so folders can be named and
  arranged as you like, differently on each machine. `crew repos` shows what each one found, and so
  do the project's settings. With several copies, the one in the project's `--dirs` counts, then a
  clone before a worktree, then the shortest path; `crew project set shop --at router=pc:work/router`
  names another (a full path, `~/...`, or one inside the runner's first root). On macOS the runner
  doesn't look into Documents, Desktop or Downloads by itself, since the system would ask for
  permission: add such a folder to `--dirs`.
- **A session in one of them**: `crew spawn --repo router "<brief>"` (or a task posted with
  `--repo router`, then `crew spawn --task <id>`) starts it in a git worktree of its own, on a new
  branch from the repository's default branch as it is on GitHub now. It runs on the machine that
  has the repository, or on `--on`; one that hasn't it clones it first. `--no-worktree` starts in
  the machine's main checkout. `crew repos clone router --on pc` only clones. A clone tries
  ssh where the project's other clones use it, then `gh` when it is signed in, then https with git's
  own credentials; it never asks for a password.
- **Cleaning up**: once the work in a worktree crew made is merged (its last commit is the one a
  pull request was merged with, or nothing was committed in it), everything is committed and no
  session has used it for an hour (a day when it is empty), crew asks on the dashboard whether it
  may go, one question per project. A yes removes the folder and its local branch, after the
  machine has looked again that nothing changed; the branch on GitHub stays. Files that git
  ignores, a `.env` say, are named in the question. `crew repos worktrees` lists them and why each
  stays.
- **A whole organisation**: "Add an organisation" in the project's settings lists what it has on
  GitHub, to tick; `crew repos add --owner acme --in shop` adds all but forks, archived ones and
  those in a project already (`--list` only shows them).
- **Where new clones and worktrees go**: in the project's folder on that machine, as `{repo}/main`
  and `{repo}/branches/{name}` on branch `crew/{name}`. That folder is the one its clones are in
  already, else one of `--dirs` that is there, else a new one named after the project in the
  runner's first root. `crew project set shop --folder work/shop --clones '{repo}' --worktrees
  '{repo}-trees/{name}' --branches 'ann/{name}'` (or the settings page) changes it: relative
  paths with `/`, the same on every system. Crew only adds folders. It never puts one inside
  another checkout or into a folder with something in it, and it doesn't remove worktrees.
- **Shares**: `crew project set velt --shares pc=9,mac=1` keeps that many sessions on a machine for
  a project. Others may borrow what it leaves unused; a project over its share starts nothing new
  while another needs its own, and asks you for one more. `--profiles a,b` limits the subscriptions its
  sessions may use.
- **New sessions** start with the project's `--model` and `--mode` where it has them, else the
  crew's; its cloud sessions work in `--repo`, or in `--cloud-repo` if that is another. They are
  told their project and given its `crew` memory, like the ones on your machines.
- **Without asking**: "Sessions may do this without asking" in the project's settings (or `crew project
  set velt --routine on`) lets its sessions push their own branches, open pull requests and claim
  tasks, and lets its coordinator lift a limit in a session's brief ("read-only", "hold until GO").
  Without it, Claude Code's `auto` mode can refuse such a push even when the coordinator says go. It
  is one rule in `autoMode.allow`, added to a session's settings when it starts or resumes, and in a
  cloud container by crew's setup script; your own settings on your machines stay as they are.
  Merging, pushing to the default branch, deploying, deleting, secrets and spending aren't covered.
  Only the operator changes it.
- **Done with one?** `crew project set velt --archive on` stops its coordinator and takes it off the
  sidebar; memories and history stay, and `--archive off` brings it back.
- `crew who`, `tasks`, `sessions`, `memories` and `cloud` show your project's; `--in <id>` another's,
  `--in all` everything.
- **The dashboard**: Home lists what needs you in any project, then how each one is doing. Each
  project has its own overview, sessions, tasks, pull requests, messages, memory and settings in
  the sidebar (on a phone: the name at the top switches project). Fleet > Shares shows who uses
  the machines and subscriptions.

Only you (the dashboard, or your own session on a machine tagged `trusted` or `maintainer`) add,
change and move projects. An older `crew` on another machine keeps working with a hub that has
projects; it only lacks the new commands.

### Tasks for the coordinator

A task posted from the dashboard goes to **the coordinator** by default (*The coordinator decides*;
`crew post ... --to coordinator`): whoever coordinates at the time gets it, also after a handover, and
hands it on to a running session (`crew assign`) or a new one (`crew spawn --task <id>`, on the task's
**Model**). *Anyone matching* lets the first matching session claim it; an agent's name assigns it
directly; **Start a session for it** on an open task does it yourself. A task addressed to someone who
has left goes to the coordinator.

**The board keeps itself.** Every session started with a brief (`crew spawn`, New session, a cloud
start) gets a task, tied to it: *In progress* while it works, *Waiting for a check* when it has finished
its turn or stopped working (failed, lost). Stopping a session after its last turn closes its task as
done, with what it said last; stopping it at work cancels it. A message with more to do opens it again, a
handover moves it to the successor, and the worker or its starter can close it with `crew done`. Work
that is planned but not started is an open task: `crew post`, then `crew spawn --task <id>`.

The coordinator is a role, not a name: whoever coordinates now may claim, close, cancel and
reassign any task, also those posted by or for an earlier coordinator's name, and what is
addressed to an earlier coordinator (messages, task results) reaches it. A successor that fails
to start gives the tasks it inherited back to the coordinator.

### Messages to a group

`crew send <name> ...` reaches one session; `crew send tag:mac ...` every session with that tag (machines
and cloud sessions are tagged: `mac`, `windows`, `linux`, `cloud`); `crew send machine:<runner> ...` every
session on that machine. `crew send all` reaches everyone, and since each message costs every session a
turn, a broadcast only wakes them when it comes from the operator or the coordinator (or with `--wake`);
anyone else's rides along with the session's next event, at most half an hour later.

`crew send operator ...` tells you something that needs no decision (a link to look at, say). It
stands under "Needs you" on Home until you press "Got it", at most as loud as an info alert: your
devices only ring for it if you asked to hear about those. A decision is still a `crew ask`.

### Models

A session runs the subscription's default model (Opus 5.6 on Max) unless one is picked: **Model** in the
dashboard's New session and coordinator forms, `crew spawn --model fable|opus|sonnet|haiku`, or a full id.
Each session shows the model it actually runs. Switch a running one from its page (**Model**) or with
`crew model <session> <model>`: the same conversation carries on, and its next request runs on the new model.

`fable`, `opus`, `sonnet` and `haiku` mean the newest of each: Claude Code picks the version for sessions on
your machines, and a cloud start runs the newest one the hub has seen them run. So after a Claude Code update
the first session on `opus` (or on a default that is an Opus) moves cloud starts on too. A full id stays as it is.

Some models have a weekly limit of their own on top of the subscription's (Fable's week). When that runs out
crew doesn't move the work to another subscription: the session carries on with the next model on the same
one (Fable, then Opus, then Sonnet), a new session asking for it starts on the next one, and both go back
once that week resets. The session's page says so (*asked Fable: its week is used up*). Only the shared
session and week windows take a profile out.

**Crew defaults.** `crew model default opus` and `crew effort default high` (or Fleet > Subscriptions >
*Session defaults*) set what every spawn, handover, cloud start and resume runs on when it doesn't name its
own; `none` clears them, and `CREW_DEFAULT_MODEL` / `CREW_DEFAULT_EFFORT` in the hub's `~/.crew/env` seed
them until then.

**Reasoning effort.** `crew spawn --effort low|medium|high|xhigh|max` (the New session form's **Effort**),
or `crew effort <session> <level>` (the menu beside the model in its chat). Claude Code takes the effort when
a session starts, so a change to a running one applies from its next start, a resume; a handover keeps it.
Cloud sessions run on their routine's.

### OpenAI Codex sessions

A runner drives [OpenAI Codex](https://github.com/openai/codex) beside Claude Code, as a second engine
(tested with Codex CLI 0.179). It speaks `codex app-server`, Codex's JSON-RPC protocol over stdio (the one
[`@sigx/ai-agent-codex-cli`](https://github.com/signalxjs/ai/tree/main/packages/ai-agent-codex-cli) maps): a
thread per session, a turn per message, and a message during a turn steered into it.

```sh
codex login                                   # once per ChatGPT account (or OPENAI_API_KEY)
crew profiles                                 # mac/codex (Codex) [plus]  ready  five_hour 3% · seven_day 1% ...
crew spawn "Port the parser tests to Rust" --engine codex --effort high
crew spawn "..." --model gpt-5-codex          # a Codex model implies --engine codex
```

- **Profiles.** `~/.codex` is the profile `codex`, every `~/.codex-<name>` is `codex-<name>` (each its own
  `CODEX_HOME`, so one machine can hold several ChatGPT subscriptions). `crew profile add codex-work` makes one;
  `crew profile login <runner>/codex-work` signs it in from anywhere with a device code (open the link, enter
  the code; nothing to send back). Their usage windows show beside Claude's, and `--profile any` picks among
  Codex profiles for a Codex session.
- **The crew's events** reach a Codex session as messages that start with `[crew]`: it has no Monitor to run
  `crew watch` in, so its runner relays them, steering them into a running turn or starting one when it is
  idle. `crew say`, `interrupt`, `stop`, `kill`, `relieve` and `handoff` work as for Claude Code; a handover
  goes to another Codex profile.
- **Modes.** `bypassPermissions` (the default) runs Codex with `danger-full-access`, `plan` read-only, every
  other mode in `workspace-write` with the network on. In that sandbox it can't commit, make a worktree beside
  the checkout or start a browser; in `auto` Codex's own reviewer (`auto_review`) decides on what goes past it,
  in the others it is refused.
- **Models and effort** are Codex's own: `crew model <session> <codex model>`, `crew effort <session>
  none|minimal|low|medium|high|xhigh|...` (from its next turn: Codex takes both with every turn). `crew model
  default <codex model>` is the default of Codex sessions only (`none --engine codex` clears it).
- **Codex sessions you start yourself.** `crew install-hooks` (run by `install.sh` / `install.ps1`) adds
  crew's SessionStart and SessionEnd hooks to every `~/.codex*/hooks.json` and trusts crew's own there (Codex
  runs a hook only once it is trusted; `/hooks` in Codex shows them). Such a session joins the crew as
  `<host>-<id>` with the crew guide, and a small relay (`crew codex-relay`) brings it the crew's events with
  `codex queue`: Codex takes them in at once when the session is idle and after the turn when it is busy. The
  relay ends when the Codex TUI does.
- The runner finds `codex` on `PATH` (`--codex <path>` or `CREW_CODEX` otherwise). Cloud sessions stay Claude
  Code's.

## Running unattended (away from the machine)

For a hub, runner and coordinator that keep going while nobody is at the machine:

1. **Start with Windows, signed in or not.** Install with `-Unattended`:

   ```powershell
   pwsh -File install.ps1 -Tags windows,maintainer,github -RunHub -Repo owner/name -RunRunner -Roots C:\Dev `
     -Token <secret> -Tunnel token -TunnelToken <token> -PublicUrl https://crew.example.com -Unattended
   ```

   It asks for your Windows **account password** (not your PIN) once and gives it to Task
   Scheduler, which runs the tasks as you at startup (a minute after boot) and at logon, and starts
   a hub or runner that died again every minute. A stored password rather than "S4U" because the
   tasks need what Windows keeps for you (gh's GitHub login for the PR ledger). Check it took:
   `Get-ScheduledTask crew-hub | Select-Object -ExpandProperty Triggers` lists a boot trigger,
   and `(Get-ScheduledTask crew-hub).Principal.LogonType` says `Password`. Then restart the
   machine, don't sign in, and open the dashboard from your phone.
2. **Keep the coordinator running.** Start it from the dashboard with *Keep it running* ticked (or
   `crew coordinator keep on`). After a reboot, a crash or a runner restart the hub resumes the last
   coordinator (the same conversation, all its context) once its runner is back, else starts a new
   one from the setup; one you stopped yourself stays stopped. At most 3 tries an hour, and a *No
   coordinator running* alert after 5 minutes without one.
3. **Hear about problems.** Press *Notify me* on the dashboard on your phone (see Alerts), or set
   `CREW_ALERT_WEBHOOK` (an ntfy topic, Slack, ...):
   alerts reach you, including a coordinator down, a profile signed out or at its limit, and
   questions waiting for you. Sign a profile in again from anywhere with the dashboard's Sign in.
4. **Outside crew** (Windows and the machine):
   - Power: never sleep or hibernate (`powercfg /change standby-timeout-ac 0`,
     `powercfg /change hibernate-timeout-ac 0`); in the BIOS, power on after a power loss.
   - Windows Update will still restart the machine; that's what step 1 is for. To be safe for a
     trip, *Pause updates* (Settings, Windows Update) covers up to five weeks.
   - The tunnel runs inside the hub (cloudflared is its child), so it comes back with the hub.
5. **Updates while you're away.** Fixes ship as GitHub releases and are installed from the
   dashboard (next section). A bad one puts itself back.

## Updates from the dashboard

Fixes reach the hub and the machines as GitHub releases, installed from the dashboard (Fleet >
Updates) or with `crew update`, with no one at the machine and with no way to lose the crew to a
bad build:

1. **Release.** Bump `src/version.velt` and `package.velt`, merge, then
   `git tag v0.3.2 && git push origin v0.3.2`. The release workflow refuses a tag that doesn't
   match the version, builds every platform and publishes the binaries, the dashboard and
   `SHA256SUMS`.
2. **The hub.** *Check for releases* (the hub also looks every 6 hours through `gh`, which works
   for private repositories; the repository is `CREW_RELEASE_REPO` in the hub's `~/.crew/env`,
   which both install scripts set to the checkout's GitHub origin, never `--repo`, the project the
   crew works on; `crew update check` reads `~/.crew/env` and `~/.crew/dist` again and says which
   repository it reads), then *Install on the hub*. The hub:
   - downloads the release into `~/.crew/releases/<tag>` and checks every file against `SHA256SUMS`;
   - runs the new build (`crew version`), then runs it as a hub on a spare port (port + 100), cut off
     from everything (its own home, no tunnel, alerts, discovery or GitHub), over a copy of the
     state. It has to load the state and answer with the same tasks and sessions;
   - backs the state up (`~/.crew/backups`, the newest 10), stages the new version and restarts
     into it (the dashboard reconnects within seconds and offers a reload for the new dashboard).
   Anything that fails up to here leaves the running hub alone and says why.
3. **On trial.** `crew supervise`, which the service runs, starts the new version from
   `~/.crew/versions/<tag>` on trial. If the new version crashes twice, doesn't answer on its port
   within 90 s, or doesn't report healthy within 4 minutes, the supervisor puts the version before
   back by itself. The dashboard and alert webhooks then show *Hub update rolled back* with the
   reason. A version that runs well for a minute is kept: it becomes `~/.crew/bin/crew` (the CLI
   that hooks run), and the hub starts handing it out at `/dl/`. *Roll the hub back* returns to the
   previous version on purpose. If the state ever doesn't load, the hub falls back to the newest
   backup before it would start empty.
4. **The machines.** Once the hub hands a release out, each runner shows *Update to <tag>* (or
   *Update N runners* for all of them). A runner waits until it runs no sessions (*Now* stops
   them, and `crew say` resumes them later), downloads its build from the hub, checks it against
   the hub's `SHA256SUMS`, and goes through the same trial and rollback under its own supervisor.
   A machine with no runner: `crew update self`. Cloud sessions get the new build when they
   start.

The supervisor (`~/.crew/bin/crew-supervisor`) is a copy that only the install scripts replace,
so a bad release can't break the part that undoes it. **Once per machine**, before relying on
this, run the install script again (`install.ps1 -RunHub`/`-RunRunner` with your usual options,
or `install.sh --run-hub`/`--run-runner`) so the hub and runners run under it. Until then they
show as *not supervised* and the dashboard won't update them. Running the install script again
later always goes back to the build from your checkout. On Windows that install needs an elevated
PowerShell (it registers scheduled tasks): run without one, it asks Windows for it (UAC) before
building; a session with no desktop (under a service) gets the command to run on the desktop
instead. Updates after that need neither elevation nor the password.

On Windows, `install.ps1 -RunHub` also allows the hub's ports from the local network (TCP 4747,
UDP 47470 for discovery, local subnet only). Windows' own "allow access" prompt makes a rule for
one `crew.exe` path; an update runs the hub from another (`~/.crew/versions/<tag>`), with nobody
there to allow it, and the LAN would lose the hub while the tunnel still worked. Runners that were
live before a hub update and don't come back within 3 minutes raise an alert that says so.

One supervisor runs per role: a second one (a task started twice) leaves while the first one's
hub or runner runs. A runner that starts ends the sessions the runner before it left running (a
killed runner can't end them, and on Windows nothing does), so a resume never runs a session
twice; each session it ended is *lost* and `crew say` resumes it, once, told that its monitors are
gone. A hub that starts ends the `cloudflared` the hub before it left.

```
crew update                       what runs where, the releases, how the last update went
crew update hub [tag]             the same as Install on the hub (latest by default)
crew update rollback              back to the version before
crew update runners [name|all] [--force]
crew update self                  this machine's CLI from the hub
crew restart hub                  the hub starts again under its supervisor, same version
crew restart runner [name|all] [--force]
                                  the same for runners, once they run no sessions (--force: now)
```

`--force` stops the sessions there. Crew resumes them by itself, with their conversations and the
coordinators first, once the runner is up and its new version has held; not the ones somebody
stopped or resumed meanwhile.

### Two notices for the coordinator

- **A stalled session.** One that is working but has said and done nothing for 45 minutes
  (`CREW_STALL_MIN` on the hub) sends whoever started it one `SESSION STALLED` line, with the last
  thing it did; a long build can look like this, so it is a prompt to look (`crew log`), not an
  interrupt. A new line and a new silence tell it again.
- **One crew name, two machines.** A session joining under a name that is still live on another
  machine (a copy left running, `CREW_NAME` set twice) tells the coordinator: both would get that
  name's messages and tasks.

## Housekeeping

The hub keeps its state in one file and writes it on every change, so it drops what nobody needs,
at start and every hour:

- an ended session's transcript after a day (its last 100 lines stay), the session itself after
  `CREW_SESSION_KEEP_DAYS` (default 1; its handover notes stay with the handovers), and one that
  failed without ever running (a successor whose folder wasn't there) after an hour. *Clear
  ended* on the Sessions page removes every ended one at once;
- titles that are a pasted handover header ("#8 28s ago: a (s4) -> b ...") get a readable one;
- cloud sessions not heard from for a day count as ended; ended ones go after `CREW_KEEP_DAYS`
  (default 14), or sooner when there are more than 100;
- finished tasks (done, failed, cancelled) after `CREW_KEEP_DAYS`, and beyond the newest 500;
- agents not seen for 3 days that no live session or open task refers to.

Events (2,000), handovers (100), sign-ins (50), answered questions (50) and alerts are capped as
they come. Logs (`--log`, the runner's too) move to `<file>.1` at 5 MB, and of the state files
moved aside as unreadable only the newest 3 are kept.

## Alerts

The hub looks at the crew every 30 seconds and tells you what needs a person, once:

| Alert | When |
|---|---|
| runner down | a runner hasn't reported for 2 minutes (critical when sessions were on it) |
| low memory / disk, overloaded | under 10% (5%: critical) memory free, under 5% disk, load over 1.5 per core; held for two looks |
| usage | a profile at 90% of a window; hit its limit (critical with sessions on it); logged out after use |
| no capacity | every profile is limited, logged out, full or down while work is running: a coordinator can't hand over |
| stuck | a session working with no output for 20 minutes |
| failed / lost | a session failed or its runner lost it (for an hour) |
| orphans | a coordinator ended without handing over, leaving sessions that report to nobody (critical) |
| waits for you | a session you started finished its turn 30 minutes ago (info) |

- **One alert per thing.** It is keyed by the runner, profile or session, so a condition that lasts
  hours is one alert, updated in place. It notifies when it starts and again only if it gets
  worse; it resolves by itself when the condition clears, and a resolved critical one says so.
  A condition that clears and comes back within 30 minutes reopens quietly. `crew alerts ack <id>`
  silences one until it resolves or gets worse.
- **Batched.** What one look finds goes out as one message.
- **Where they go:** the dashboard's alert bar (with Ack) and, with "Notify me", notifications on
  your devices (below); `crew alerts` (`--all` for resolved ones); `ALERT` lines on
  `crew watch --as operator`; and webhooks, set on the hub:

```sh
CREW_ALERT_WEBHOOK=https://ntfy.sh/<your-topic>,https://hooks.slack.com/services/... crew hub
CREW_ALERT_MIN=warning      # info | warning (default) | critical
crew alerts test            # a test message through them
```

**On your phone, tablet or computer:** open the dashboard over https (`crew hub --tunnel`, or your
own address) and press *Notify me* there; notifications then come when the dashboard isn't open too.
Android and computers: any current browser. iPad and iPhone: only as a Home Screen app, which *Notify me*
in Safari leads you through (copy the sign-in link, Share, Add to Home Screen, open it, paste the
link, *Notify me*). They follow `CREW_ALERT_MIN` and go through the browser maker's push service
(Apple, Google, Mozilla or Microsoft), which gets an empty message: the device fetches the text from
the hub itself. The devices, and the key the hub signs with, are in `push.json` beside the hub's
data; the panel lists them, and turns off one you lost.

Slack and Discord webhooks get their own message format, ntfy (ntfy.sh or your own; good for
phone push) gets a title, a priority by severity and a link to the dashboard, anything else a
JSON body with the alerts. Agents don't receive alerts: they have their own lines (`USAGE LOW`,
`SESSION ...`).

## Claude Code cloud sessions

Sessions on claude.ai/code (and the Claude apps) run in cloud containers; they join the crew like
any other session, so a coordinator can post them tasks, message them and hear from them. Each
joins as `cloud-<first 8 of its id>` with the tag `cloud` (plus `CREW_TAGS`), and the dashboard
links it to its page on claude.ai. Set the environment up once (claude.ai, the environment's
settings):

1. **Network:** allow the hub's host (your tunnel's hostname: use a named tunnel, the quick
   tunnel's address changes on every start) in the environment's allowed hosts.
2. **Token:** add a network secret for that host with the header `x-crew-token` and your
   `CREW_TOKEN` as the value. The egress proxy adds it to crew's requests; the token never sits in
   the container.
3. **Setup script:**

   ```sh
   curl -fsSL https://crew.example.com/install/cloud.sh | sh -s -- --tags linux
   ```

   It downloads crew from the hub (`/dl/crew-linux-<arch>`), writes `~/.crew/env`, installs the
   `/crew` command and the SessionStart/SessionEnd/Stop hooks. Every new session in that environment
   joins, also those a cloud coordinator creates.

Then `crew who` shows them (`crew post --tags cloud`, `crew send cloud-1a2b ...`). They are
ordinary members: they hand over, report usage lines and get tasks; runners and `crew spawn`
stay for your own machines (a cloud container can't host sessions for others).

crew trusts the container's proxy CA by itself (`SSL_CERT_FILE`; `CREW_CA_FILE` names another
CA anywhere). The container's egress proxy adds the network secret only to requests that go
through it and carry no `x-crew-token` of their own, so behind a proxy (`HTTPS_PROXY`) crew talks
through `curl`, which uses it (velt's own HTTP client doesn't yet:
[velt#3693](https://github.com/velt-lang/velt/issues/3693)), and sends no token unless
`CREW_TOKEN` is set.

An environment may keep its setup from an earlier run: new sessions then start with the crew
binary the setup script fetched then, not the hub's current one. After updating the hub's
builds, change the setup script (even a comment) so the environment sets up again. For a single repository instead of a whole environment, commit the hooks:
`crew install-hooks --project` writes `.claude/settings.json` calling `crew` from `PATH`.

### Release builds

`.github/workflows/release.yml` builds crew for Linux (x86_64, aarch64), macOS (arm64, x86_64)
and Windows, tests it, and publishes a GitHub release with the binaries (`crew-<os>-<uname -m>`),
the dashboard (`crew-web.tar.gz`), the `/crew` command and checksums: push a tag
(`git tag v0.2.0 && git push origin v0.2.0`) or run the workflow by hand (a prerelease).
`.github/workflows/ci.yml` tests every push and pull request on Linux, macOS and Windows.

The hub hands the builds to cloud containers, which can't read a private repository's releases:
on the hub machine, `crew dist pull` (with your `gh` login; the repository from `--repo`,
`CREW_RELEASE_REPO`, or the origin of the crew checkout you run it in) puts the latest release
into `~/.crew/dist`, served at `/dl/` with its `SHA256SUMS`; `install.sh --run-hub` does it when
`gh` is there. A hub on Linux also serves its own binary. A container with GitHub access to the
repository falls back to `gh release download`.

### Starting cloud sessions from crew

Crew can start a Claude Code cloud session by itself, with nobody at a screen: `crew spawn --cloud "<brief>"`
or `crew spawn --cloud --task <id>` (its brief and model; the task is assigned to the session when it joins),
`--model`, `--profile <p>|any`, `--repo <github url>`; in the dashboard **New session → Runner: Claude Code
cloud**, or **…in the cloud** on an open task. The operator, the coordinator and trusted members may.

How: a runner that has the profile runs `claude -p` under it and, with Claude Code's own routine tool,
keeps one **crew cloud worker** routine for that account: it sets the routine's first message and model and
runs it (the account's token never leaves Claude Code). The cloud session runs in the account's environment
whose name contains **crew** (or `CREW_CLOUD_ENV` on the runner: one id, or `profile=env_...,...`); with
profiles on several accounts each account needs its own such environment (an environment belongs to one
account), and `CREW_CLOUD_ENV`, if set, must name one per profile; that
environment's setup script installs crew and joins it, and the brief's `crew started <id>` ties it to the start.
The repository is `--repo`, else `CREW_CLOUD_REPO` on the hub, else the PR ledger's. `crew cloud` and the
Sessions page list them with their claude.ai links (they show on claude.ai as runs of the routine,
*⚡ crew cloud worker*). Each start costs a short Sonnet call on that profile. With several
runners offering the same profile, `--on <runner>` picks one.

A cloud session sits in the dashboard's session list under whoever started it, and opens like
any session:

- **Its chat.** claude.ai has no way to read a cloud session from outside, so its own crew hooks
  send the hub what is new in its transcript at the end of every turn (`crew log c<n>` shows it).
- **Messages into it.** What you send from its page (or `crew say c<n> <text>`) goes into the
  cloud session itself: the runner that started it posts it with `claude -p <text> --cloud
  <session>` under the same profile.
- **Stop.** `crew stop c<n>` (the page's menu) asks it to finish or undo its step, push, report
  and `crew leave`; once it has left it shows as ended. `crew remove c<n>` (or *Clear ended*)
  takes it off the hub. `crew cloud` lists those that still run, `--all` the ended ones too.
- **Going quiet.** Most cloud sessions just finish and say nothing. One not heard from for a day
  counts as ended, and so does one that never joined; the tasks it had claimed are open again.
- **Closed is closed.** An ended cloud session that wakes and tries to go on is refused: the hub
  tells it that its work is done, its watch stops (`CLOSED`) and it doesn't try again. Writing to it
  (`crew say c<n> <text>`, or its page) opens it again. A session whose container restarted in the
  middle of its work is not closed: it joins again and goes on.
- **Ended, but still awake.** claude.ai wakes a session for every event of a pull request it follows,
  also one that left the crew, and each time it reads its whole conversation again. So crew has every
  cloud session unsubscribe before it ends. One that wakes all the same is reported to whoever started
  it and shown as an alert with its page, where a person can archive it (crew can't);
  `crew say c<n> --final <text>` writes to it without bringing it back.
- **Archive.** Only claude.ai can archive a cloud session (its page, ⋯, Archive): the dashboard
  links there, and says so once the session has ended.

## Reaching the hub from anywhere: Cloudflare Tunnel

With a tunnel, anyone who has `CREW_TOKEN` can start sessions on your runners, so the hub refuses
`--tunnel` without one (and a hub without a token refuses requests that arrive through any
Cloudflare tunnel). Install [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)
on the hub's machine, then one of:

```sh
export CREW_TOKEN=$(openssl rand -hex 20)

# 1. Quick tunnel: no account, a new https://<random>.trycloudflare.com address each start
crew hub --tunnel quick                  # the address is logged and shown in the dashboard header

# 2. A tunnel you manage in the Cloudflare dashboard (Zero Trust > Networks > Tunnels): add a
#    public hostname, e.g. crew.example.com -> http://127.0.0.1:4747, and copy its token
CREW_TUNNEL_TOKEN=<token> crew hub --tunnel token --public-url https://crew.example.com
#    or, as a service that starts at login:
#    ./install.sh --run-hub --token $CREW_TOKEN --tunnel token --tunnel-token <token> --public-url https://crew.example.com

# 3. A locally managed named tunnel
cloudflared tunnel login && cloudflared tunnel create crew
cloudflared tunnel route dns crew crew.example.com
crew hub --tunnel crew --public-url https://crew.example.com
```

The hub runs `cloudflared` itself and starts it again if it stops. `CREW_TUNNEL_TOKEN`,
`CREW_TOKEN` and `CREW_CLOUDFLARED` (the binary) can live in `~/.crew/env` (the install script
makes it `chmod 600`); `./install.sh --run-hub --tunnel quick --token <secret>` sets it all up.

**Who can reach it.** Only whoever holds `CREW_TOKEN`. Every RPC (agents, sessions, runners,
spawning, the dashboard's data) needs it; there are no default or built-in credentials, and none
of it is in the repository, so making the repository public changes nothing. Make the token long
and random (`openssl rand -hex 20`) and keep it in `~/.crew/env` (mode 600) and, for cloud
sessions, in the environment's network secret. Without a token the hub refuses `--tunnel`, and it
refuses anything that arrives through a Cloudflare tunnel. Reachable without the token: the
dashboard's page itself (HTML and JS, no data), `/health`, the install script and the crew
binaries (`/install/`, `/dl/`: the same code as the repository; the script shows the hub's
address), and `/hook/github`, which through a tunnel takes only deliveries signed with
`CREW_GITHUB_SECRET`. To hide even those, put a Cloudflare Access policy (your email) in front of
the hostname and bypass it for `/rpc`, `/dl/*`, `/install/*` and `/hook/github`. Alert webhooks
are yours to keep private too: an ntfy topic is readable by anyone who knows its name, so use a
random one.

- Dashboard: open `https://<address>/?token=<CREW_TOKEN>` once; the browser keeps the token.
- Machines outside the LAN: `CREW_HUB=https://<address>` and the same `CREW_TOKEN`, for sessions
  and runners alike (discovery is LAN-only).
- A laptop that is sometimes home and sometimes away lists both, home first:
  `CREW_HUB=192.168.1.20:4747,https://crew.example.com`. crew uses the first that answers,
  remembers it for 5 minutes, and picks again when a call can't reach it.
  Sessions a machine's runner starts get the whole list, so they too find the hub again when the
  network changes. Where a network's IPv6 leads nowhere, crew reaches the public address through
  `curl`.
- GitHub webhooks can point at `https://<address>/hook/github` instead of `gh webhook forward`.
- For a fixed hostname, consider a Cloudflare Access policy in front of it as well (allow
  `/rpc` and `/hook/github` to the machines with a service token, or bypass those paths).

## Previews: a session's dev server, from anywhere

A session on one of your machines starts a dev server, and you are somewhere else. Open the
session in the dashboard, **Preview** tab: pick the port (those its chat mentions are offered) and
**Open**. Fleet > Machines does the same for any port on a machine, and sessions do it themselves:

```sh
crew preview 5173            # this machine's port, or the spawned session's machine
crew preview 3000 --on pc    # another machine's
crew previews                # the open ones
crew preview close p3
```

The machine's runner starts a Cloudflare quick tunnel for each preview: install `cloudflared` on
**each machine that should offer them** (`brew install cloudflared`, `winget install
Cloudflare.cloudflared`; `CREW_CLOUDFLARED` names another path). No account or DNS is needed, and
it doesn't matter how the hub itself is reached. Hub and runner both need a crew with previews.

- **Who gets in.** The address is public, but a gate on the machine answers 401 to every request
  from a browser that didn't open the preview's link with its key. The dashboard's Open button has
  the key; `crew preview` prints the address without it (`--key` prints the link: whoever has it
  gets in until the preview closes).
- **How long.** 8 hours (`--hours`, at most 72), until someone closes it, or until the runner
  restarts. Opening it again gives a new address.
- **How many.** Cloudflare limits how fast one network may open new quick tunnels (a couple of dozen
  within minutes is too many); the preview then says so, and works again some minutes later.
- **What works.** Anything over HTTP, with WebSockets, so hot reload too. The server sees requests
  for `localhost:<port>`, so Vite and Next.js need no allowed-hosts setting. Not: servers that only
  speak https, server-sent events (quick tunnels don't carry them), and cloud sessions' servers. A
  page that calls another port as `http://localhost:<port>` calls the visitor's own device: send
  those calls through the dev server's proxy.

## Secrets: keys the agents use without reading them

An agent that needs a GitHub token asks crew for it, not you in the chat:

```sh
crew secret ask GITHUB_TOKEN "to set the deploy secret on acme/app; needs repo rights"
crew secret run GITHUB_TOKEN --stdin -- gh secret set DEPLOY_TOKEN --repo acme/app
crew secret run API_KEY -- sh -c 'curl -H "Authorization: Bearer $API_KEY" https://api.example.com'
```

- `ask` puts a field on the dashboard (Home, and the project's Secrets page). You type the value in;
  the agent hears that it is there.
- `run` shows you the agent, the secret, the command and why. You allow it once, or for that
  session (any command of its, until it ends or for 12 hours), or say no. The command gets the
  value in a variable of that name, or with `--stdin` on its input, and crew takes the value out of
  what it prints: as it is, and written as base64, hex, JSON or in an address.
  Something the command leaves running is not waited for.
- While you are away it waits. The agent's command stops after 100 seconds (`--wait`) with exit code
  75, a message tells the agent when you have allowed it, and the same command then runs. An allowed
  use waits 10 minutes to be picked up.
- Each secret belongs to one project.

**The passphrase.** The first time, you choose one. It protects every secret, and it is what tells
you from an agent: every agent has the crew token, so that alone allows nothing here. The store is
unlocked in that browser tab for 12 hours, and locked again when the hub restarts. Nobody can bring
a lost passphrase back: delete `secrets.json` and `secrets.json.prev` beside the hub's data (the hub may
keep running) and type the secrets in again. Do the same if the page asks for a passphrase and you
never set one: any agent could have started the store first, though it gains nothing by it.

**Where they are.** `secrets.json` beside the hub's data (`--data`), encrypted (X25519, AES-256-GCM,
the key wrapped with the passphrase through PBKDF2), with the copy before it as `secrets.json.prev`. They are never in the hub's state, its backups,
the log or crew's messages, so a backup of the state doesn't bring them back: keep the originals.
A value goes to the machine that uses it encrypted to a key made for that one use. You can type
secrets in and allow them only over https (the tunnel) or on the hub's own machine.

**What it doesn't stop.** It keeps keys out of chats, logs and transcripts. It is no wall against an
agent that means harm: the command you allow has the value and could write it to a file or send it
somewhere, and the command and the agent's name are what the agent says. Read it before you allow it, give
keys only the rights they need, and use "for its session" only for work you would leave alone.
With a Cloudflare tunnel, what you type passes through Cloudflare, as everything on that address.

## Commands

`crew help` has them all: `join`, `leave`, `who`, `status`, `post`, `tasks`, `show`, `claim`,
`note`, `done`, `fail`, `unclaim`, `cancel`, `assign`, `wait`, `send`, `inbox`, `watch`, `hub`,
`runner`, `runners`, `spawn`, `sessions`, `log`, `say`, `interrupt`, `stop`, `kill`, `profile`,
`profiles`, `usage`, `handoff`, `machines`, `alerts`, `relieve`, `handoffs`, `install-hooks`,
`dist`, `preview`, `previews`, `project`, `memory`, `memories`, `coordinator`.

## Develop

```sh
velt test                                   # store, sessions, stream-json mapping, GitHub mapping
crew hub --port 4747 &
cd web && CREW_HUB=127.0.0.1:4747 npm run dev   # dashboard with hot reload, proxied to the hub
```

The dashboard (`web/src`) is one page per job, switched by the URL hash (`#/sessions/s5`,
`#/tasks/12`): Overview (alerts first, then a summary of everything), Sessions, Tasks, Pull
requests and Fleet (agents, runners, profiles). `store.ts` holds the hub snapshot and every action;
`views/*.tsx` only render. Below 1100px the sidebar becomes an icon rail, below 760px a bottom tab
bar, and Sessions and Tasks show one pane at a time.
