// The hub's types (src/store.velt) and its one endpoint, POST /rpc.

// The hub's history for Fleet > Stats (stats.velt): a sample every 5 minutes, totals per day.
export type RunnerSample = { name: string; cpu: number; mem: number; sessions: number };
export type StatSample = { at: number; working: number; idle: number; runners: RunnerSample[]; prsOpen?: number; prsDue?: number };
export type DayStat = {
    day: string; cost: number; started: number; turns: number; handoffs: number;
    prOpened?: number; prMerged?: number; prClosed?: number; verdicts?: number; approves?: number; reviews?: number; mergedOpenMs?: number;
};
export type Stats = { now: number; samples: StatSample[]; days: DayStat[] };

export type Agent = {
    name: string;
    host: string;
    os: string;
    tags: string[];
    dir: string;
    status: string;
    lastSeen: number;
    profile?: string;
    link?: string;
    lastWatch?: number; // when its `crew watch` last long-polled; 0 or missing: it never ran one
    project?: string; // the project it works in ('' = none)
    repo?: string; // owner/name of the checkout it works in, when it said
};

// A project (src/projects.velt): its own sessions, tasks, messages, memories and coordinator.
export type ProjectRow = {
    id: string; name: string; repo: string; dirs: string[]; between: 'coordinators' | 'ask' | 'none';
    repos?: ProjectRepo[]; // every repository it has, the main one (`repo`) first; missing: an older hub, only that one
    places?: RepoPlace[]; // where a person said they are
    layout?: Layout;
    layoutNow?: Layout; // with the usual filled in
    coordinator: string; setup: CoordinatorSetup | null;
    sessions: number; working: number; members: number; tasks: number; memories: number;
    color: string;
    follow: 'on' | 'quiet' | 'off'; // its pull requests: with reminders, listed only, not at all
    shares: Share[]; // sessions each machine keeps for it
    profiles: string[]; // subscriptions its sessions may use ([] = all of them)
    model: string; mode: string; // for its new sessions ('' = the crew's)
    cloudRepo: string; // what its cloud sessions work on ('' = its repository)
    routine?: boolean; // its sessions push, open pull requests and claim tasks without asking
    archived: number;
};
export type Follow = 'on' | 'quiet' | 'off';
/** Where a repository is on a machine: said by a person, or as its runner found it (dir '' = not there). */
export type RepoPlace = { repo: string; runner: string; dir: string };
export type RepoAt = RepoPlace & { note: string; others: string[] };
/** A worktree crew made for a session. */
export type TreeRow = { id: number; session: string; project: string; repo: string; runner: string; dir: string; branch: string; pr: number; state: string; ready: boolean };

/** A repository of a GitHub organisation or user; project: the one it is in already. */
export type OwnerRepo = { repo: string; description: string; fork: boolean; archived: boolean; private: boolean; project: string };

/** Where crew puts new clones and worktrees ('' = the usual); relative, with /, the same on every machine. */
export type Layout = { folder: string; main: string; tree: string; branch: string };
export type ProjectRepo = { repo: string; follow: Follow };
export type Share = { runner: string; max: number };
/** Sessions of several projects that may write to each other (crew joint). */
export type Joint = { name: string; by: string; at: number; members: { name: string; project: string }[] };
export type Projects = { row: ProjectRow; todos: Todo[] }[];

// What the settings page saves; what is missing stays as it is.
export type ProjectPatch = {
    name?: string; repo?: string; repos?: ProjectRepo[]; places?: RepoPlace[]; layout?: Layout; dirs?: string[]; between?: string; color?: string; follow?: string; shares?: Share[];
    profiles?: string[]; model?: string; mode?: string; cloudRepo?: string; routine?: boolean; setup?: CoordinatorSetup;
};

// How the hub would sort what it has into projects (src/setup.velt), to edit and send back.
export type SetupMemory = { from: string; to: string; chars: number };
export type SetupProject = {
    id: string; name: string; repo: string; dirs: string[]; agents: string[]; running: number; over: number; cloud: number; own: number;
    memories: SetupMemory[]; prs: number; lead: string;
};
export type SetupAsk = { kind: 'agent' | 'memory'; name: string; text: string; folder: string; project: string };
export type SetupPlan = { projects: SetupProject[]; asks: SetupAsk[]; shared: string[] };
export type SetupDone = { projects: string[]; moved: number; left: string[]; problems: string[] };

export type Note = { at: number; by: string; text: string };

export type Task = {
    id: number;
    title: string;
    body: string;
    from: string;
    to: string | null;
    os: string | null;
    tags: string[];
    status: 'open' | 'claimed' | 'done' | 'failed' | 'cancelled';
    claimedBy: string | null;
    result: string | null;
    notes: Note[];
    created: number;
    updated: number;
    /** The model the session doing it should run ('' = the subscription's default). */
    model?: string;
    project?: string;
    /** The session (s<n>, c<n>) started for it. */
    session?: string;
    /** Crew keeps it for that session: made when the session was started, closed when it is stopped. */
    auto?: boolean;
    /** How that session does: 'check' = it waits, or ended after its turn. */
    phase?: '' | 'working' | 'check' | 'stopped';
    /** What it says. */
    doing?: string;
    /** Which of its project's repositories it is about. */
    repo?: string;
    /** The issues and pull requests it is about, with what GitHub last said (links.velt). */
    linkRows?: LinkRow[];
};

/** An issue or pull request a task is about. `state`: an open pull request's ledger status
 *  (REVIEW DUE, WAITING AUTHOR, DRAFT, APPROVED, NOT LANDED…), else open, merged, closed or ''. */
export type LinkRow = { ref: string; repo: string; number: number; kind: '' | 'pr' | 'issue'; how: string; does: boolean; state: string; title: string; url: string };

/** Whether a link is a pull request doing the task that is still in review: open, not a draft,
 *  and not waiting for its author's changes. One the brief only mentions doesn't count. */
export const inReview = (l: LinkRow) => l.does && l.kind === 'pr' && !['merged', 'closed', 'DRAFT', 'WAITING AUTHOR', ''].includes(l.state);

export type CrewEvent = {
    seq: number;
    at: number;
    kind: string;
    from: string;
    to: string | null;
    task: number;
    text: string;
    project?: string; // whose it is ('' = every project's: machines, subscriptions)
    origin?: string; // a message from another project: which
};

export type MachineStats = {
    at: number;
    cores: number;
    load1: number;
    cpu: number;
    memTotal: number;
    memAvail: number;
    diskTotal: number;
    diskAvail: number;
    sessions: number;
    sessionsRss: number;
    room: number;
    maxSessions: number;
};

export type Alert = {
    id: number;
    key: string;
    severity: 'info' | 'warning' | 'critical';
    title: string;
    text: string;
    firstAt: number;
    lastAt: number;
    resolvedAt: number;
    acked: boolean;
    count: number;
};

export type HandoffRecord = {
    id: number;
    at: number;
    from: string;
    fromSession: string;
    to: string;
    toSession: string;
    runner: string;
    profile: string;
    notes: string;
    sessions: string[];
    tasks: number[];
    auto: string;
};

export type Runner = {
    trees?: boolean; // it can clone and make worktrees
    looked?: number; // when it last looked for the projects' repositories (missing: an older crew)
    name: string;
    host: string;
    os: string;
    roots: string[];
    bypass: boolean;
    profiles?: string[];
    machine?: MachineStats;
    lastSeen: number;
    version?: string; // missing: older than updates from the dashboard
    build?: string; // its versions/<tag> ('' = the installed binary)
    supervised?: boolean; // under crew supervise: can update itself and roll back
    update?: string; // how its update goes
    updateAt?: number;
    previews?: boolean; // it can open previews
};

// A dev server on a machine, opened through a tunnel (src/preview.velt).
export type Preview = {
    id: string;
    runner: string;
    session: string; // '' = nobody's in particular
    port: number;
    by: string;
    project?: string;
    status: 'starting' | 'open' | 'closed' | 'failed';
    url: string;
    key: string;
    note: string;
    at: number;
    updated: number;
    until: number;
};

// The hub's own update (src/hubupdate.velt).
export type UpdateInfo = { phase: '' | 'downloading' | 'checking' | 'testing' | 'restarting' | 'done' | 'failed' | 'rolled-back'; tag: string; text: string; at: number; by: string };
export type UpdateRecord = { at: number; from: string; to: string; outcome: 'installed' | 'failed' | 'rolled-back'; text: string; by: string };
export type ReleaseInfo = { tag: string; name: string; publishedAt: string; prerelease: boolean; latest: boolean };
export type HubInfo = {
    version: string;
    build: string;
    supervised: boolean;
    previous: string;
    dist: string;
    update: UpdateInfo | null;
    updates: UpdateRecord[];
    releases: ReleaseInfo[];
    releasesAt: number;
    releasesNote: string;
    releasesRepo?: string;
};

export type UsageWindow = { window: string; utilization: number; resetsAt: number; status: string };

export type ProfileRow = {
    runner: string;
    os: string;
    live: boolean;
    name: string;
    note: string;
    account: string;
    state: 'ready' | 'limited' | 'logged out' | 'runner down';
    limitedUntil: number;
    limit: string;
    running: number;
    cloud?: number; // cloud sessions of its account on the crew
    cloudWaits?: number; // and those that started but have no machine yet
    usage: UsageWindow[];
    usageAt: number;
    used: number;
    plan: string;
    usageNote: string;
    loginExpires?: number; // ms, when its login runs out; 0 = unknown
    engine?: Engine; // claude (Claude Code) or codex (OpenAI Codex)
    models?: ModelInfo[]; // Codex: the models it may use, with the efforts each takes
};

/** A model a Codex login may use (Codex's model/list): its reasoning efforts differ by model. */
export type ModelInfo = { id: string; label: string; efforts: string[]; isDefault: boolean; effort: string };

/** The program a profile or session runs: Claude Code or OpenAI Codex. */
export type Engine = 'claude' | 'codex';

// A remote sign-in (crew profile login): the runner's link, then the code from claude.ai.
export type LoginRecord = {
    id: string;
    runner: string;
    profile: string;
    by: string;
    status: 'starting' | 'open' | 'code' | 'done' | 'failed';
    url: string;
    code?: string; // a Codex sign-in: the code to enter at the link (nothing comes back)
    note: string;
    at: number;
    updated: number;
};

// sub: the subagent a line belongs to (its Agent/Task call id); ref: a tool call's id, or the
// call a result answers.
export type Line = { n: number; at: number; kind: string; text: string; sub?: string; ref?: string };

export type Session = {
    repo?: string; // the repository it was started in
    tree?: { dir: string; main: string; branch: string; base: string };
    id: string;
    runner: string;
    os: string;
    dir: string;
    by: string;
    title: string;
    mode: string;
    model: string;
    /** The model Claude Code says it runs (model is what was asked; "" = the subscription's default). */
    runModel?: string;
    /** What was asked, while crew runs another because that model's week is used up. */
    wantModel?: string;
    profile?: string;
    agent: string;
    status: 'queued' | 'starting' | 'working' | 'idle' | 'stopping' | 'exited' | 'failed' | 'lost' | 'cloud';
    engine?: Engine; // missing: claude
    effort?: string; // its reasoning effort ('' = the default) // cloud: a cloud session crew started, on the crew
    claudeId: string;
    cost: number;
    turns: number;
    steps?: number; // tool calls so far: moves while a turn runs
    context?: number; // tokens in its context now
    tokensOut?: number; // output tokens, all turns
    tokensSpent?: number; // every token sent and written, all turns
    exit: string;
    created: number;
    updated: number;
    lines: Line[];
    nextLine: number;
    continues?: string;
    relievedAt?: number;
    role?: string; // 'coordinator'
    tags?: string[];
    project?: string;
};

// How the last coordinator was started (the dashboard starts the next one the same way).
export type CoordinatorSetup = { runner: string; dir: string; profile: string; prompt: string; tags: string[]; keep?: boolean };

// A decision a session needs from a person: held until answered (or decided with its
// recommendation at decideAt, when the session asked for that).
export type QuestionOption = { label: string; description: string };
export type Question = {
    id: number;
    from: string;
    question: string;
    options: QuestionOption[];
    recommended: number; // 1-based, 0 none
    at: number;
    decideAt: number;
    status: 'open' | 'answered' | 'decided' | 'withdrawn';
    answer: string;
    choice: number;
    answeredBy: string;
    answeredAt: number;
    to?: string; // the session deciding first (a coordinator); '' = you
    escalatedBy?: string;
    escalateAt?: number;
    project?: string;
    relay?: { from: string; project: string; text: string }; // may this message go to that project?
    share?: { project: string; runner: string }; // may it start one session more there?
    tidy?: number[]; // remove these worktrees?
    forWhom?: string[]; // sessions that need your own word: your answer goes to them too
};

// What an agent asked the secret store for: a value to type in, or to use one in a command.
export type SecretAsk = {
    id: number;
    kind: 'value' | 'use';
    from: string;
    project: string;
    names: string[];
    why: string;
    command: string;
    where: string;
    at: number;
    status: 'open' | 'given' | 'allowed' | 'denied' | 'gone';
    endedAt: number;
    how: '' | 'once' | 'session' | 'again';
};
export type SecretInfo = { project: string; name: string; note: string; at: number; usedAt: number; usedBy: string; uses: number };
export type SecretState = { setUp: boolean; open: boolean; broken: string; since: number; secrets: SecretInfo[] };

// A memory the hub keeps: "coordinator" goes to every coordinator, "crew" to every session, of its
// project ('' = shared by all).
export type Memory = { name: string; text: string; updated: number; by: string; project?: string; was?: string; wasBy?: string; wasAt?: number };

export const MODES = ['auto', 'acceptEdits', 'plan', 'default', 'dontAsk', 'bypassPermissions'];

export function ended(s: Session): boolean {
    return s.status === 'exited' || s.status === 'failed' || s.status === 'lost';
}

export type Snapshot = {
    defaultEffort?: string; // the crew's default reasoning effort (crew effort default)
    defaultModel?: string; // the crew's default model (crew model default)
    usagePolicy?: { owner: boolean; at: number }; // when crew moves sessions to another subscription; missing: an older hub
    defaultCodexModel?: string; // the same for Codex sessions
    agents: Agent[];
    tasks: Task[];
    events: CrewEvent[];
    last: number;
    repo: string;
    now: number;
    runners: Runner[];
    sessions: Session[];
    profiles: ProfileRow[];
    alerts: Alert[];
    handoffs: HandoffRecord[];
    publicUrl: string;
    previews?: Preview[];
    prs?: PrRow[];
    coordinatorSetup?: CoordinatorSetup | null;
    cloudStarts?: CloudStart[];
    memories?: Memory[];
    contextLimit?: number;
    coordinatorTodos?: Todo[];
    projects?: { row: ProjectRow; todos: Todo[] }[];
    questions?: Question[];
    secretAsks?: SecretAsk[];
    joints?: Joint[];
    prsSyncedAt?: number;
    prsSyncNote?: string;
    prSyncs?: PrSync[];
    trees?: TreeRow[]; // the worktrees crew made
    repoAt?: RepoAt[]; // where the machines have the projects' repositories
    hub?: HubInfo;
};

// A repository whose pull requests the hub follows, for which project, and when it last read them.
export type PrSync = { repo: string; project: string; at: number; note: string };

// The hub's PR ledger: one row per open PR with what is due.
export type PrRow = {
    repo?: string; // owner/name (missing: the hub's own repository)
    number: number;
    title: string;
    author: string;
    draft: boolean;
    status: string;
    since: number;
    due: boolean;
    mark: string;
    markBy: string;
    verdict: string;
    verdictBy: string;
    verdictAt: number;
    pushedAt: number;
    head: string;
    waiting?: string; // a comment or review from outside the crew it hasn't answered
    waitingAt?: number;
};

// A loose end: what an agent still has to follow up (the hub reminds it with REMIND lines).
export type Todo = { key: string; text: string; since: number };

// The PR board's columns, in the order they need attention.
export const PR_STATUSES = ['RE-REVIEW DUE', 'REVIEW DUE', 'APPROVED, STALE', 'APPROVED, NOT LANDED', 'WAITING AUTHOR', 'DRAFT'];

export const OPERATOR = 'operator';

const TOKEN_KEY = 'crew.token';

function token(): string {
    const params = new URLSearchParams(location.search);
    const fromUrl = params.get('token');
    try {
        if (fromUrl) {
            localStorage.setItem(TOKEN_KEY, fromUrl);
            // Kept by the browser from now on: off the address bar and out of history, so it doesn't
            // turn up in a screenshot, a synced tab or a shared link.
            params.delete('token');
            const rest = params.toString();
            history.replaceState(history.state, '', `${location.pathname}${rest ? `?${rest}` : ''}${location.hash}`);
        }
        return fromUrl ?? localStorage.getItem(TOKEN_KEY) ?? '';
    } catch {
        return fromUrl ?? '';
    }
}

/** Signs in with a sign-in link or the token itself; false when there is none in it. */
export function signInWith(text: string): boolean {
    const t = text.trim();
    let key = t;
    if (/^https?:\/\//.test(t)) {
        try {
            key = new URL(t).searchParams.get('token') ?? '';
        } catch {
            key = '';
        }
    }
    if (key) localStorage.setItem(TOKEN_KEY, key);
    return key !== '';
}

/** A link that signs another browser in. */
export const signInLink = (at = location.origin) => `${at.replace(/\/+$/, '')}/${token() ? `?token=${encodeURIComponent(token())}` : ''}`;

export class RpcError extends Error {
    constructor(public status: number, message: string) {
        super(message);
    }
}

// What the hub gave this tab for the secret store's passphrase: gone with the tab, and after 12 hours.
const VAULT = 'crew.vault';
export const vaultToken = () => sessionStorage.getItem(VAULT) ?? '';
export const keepVaultToken = (t: string) => (t ? sessionStorage.setItem(VAULT, t) : sessionStorage.removeItem(VAULT));

// What tells this browser from an agent that guesses at the passphrase.
const DEVICE = 'crew.device';
export const deviceKey = () => localStorage.getItem(DEVICE) ?? '';
export const keepDeviceKey = (k: string) => localStorage.setItem(DEVICE, k);

export async function rpc<T>(op: string, args: Record<string, unknown> = {}): Promise<T> {
    const res = await fetch('/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-crew-token': token(), ...(op.startsWith('secret-') && vaultToken() ? { 'x-crew-vault': vaultToken() } : {}) },
        body: JSON.stringify({ op, as: OPERATOR, ...args }),
    });
    const text = await res.text();
    if (!res.ok) {
        let msg = text;
        try {
            msg = JSON.parse(text).error ?? text;
        } catch {
            // not JSON
        }
        throw new RpcError(res.status, msg);
    }
    return JSON.parse(text) as T;
}

/** The models to pick from ("" = the subscription's default). */
export const MODEL_CHOICES: [string, string][] = [
    ['', 'Default for the subscription'],
    ['fable', 'Fable'],
    ['opus', 'Opus'],
    ['sonnet', 'Sonnet'],
    ['haiku', 'Haiku'],
];

// Claude Code's reasoning effort levels (--effort).
export const EFFORT_CHOICES: [string, string][] = [
    ['low', 'Low'],
    ['medium', 'Medium'],
    ['high', 'High'],
    ['xhigh', 'Extra high'],
    ['max', 'Max'],
];

// Codex's reasoning effort levels (what codex app-server takes with a turn).
export const CODEX_EFFORT_CHOICES: [string, string][] = [
    ['none', 'None'],
    ['minimal', 'Minimal'],
    ['low', 'Low'],
    ['medium', 'Medium'],
    ['high', 'High'],
    ['xhigh', 'Extra high'],
    ['max', 'Max'],
    ['ultra', 'Ultra'],
    ['persistent', 'Persistent'],
];

/** A Codex model (gpt-*, codex-*, *-codex, o3 ...), as crew tells them from Claude's. */
export function codexModel(model: string): boolean {
    const m = model.toLowerCase();
    return m.startsWith('gpt') || m.startsWith('codex') || m.endsWith('-codex') || /^o\d/.test(m);
}

export function sessionEngine(s: Session): Engine {
    return s.engine === 'codex' ? 'codex' : 'claude';
}

export function profileEngine(p: ProfileRow): Engine {
    return p.engine === 'codex' ? 'codex' : 'claude';
}

export const ENGINE_LABEL: Record<Engine, string> = { claude: 'Claude Code', codex: 'Codex' };

const FAMILIES = ['fable', 'opus', 'sonnet', 'haiku'];

/** fable, opus, sonnet or haiku for an id or alias, else ''. */
export function modelFamily(model: string): string {
    const m = model.toLowerCase();
    return FAMILIES.find((f) => m === f || m.startsWith(`${f}[`) || m.startsWith(`${f}-`) || m.includes(`-${f}-`)) ?? '';
}

/** What a person reads: claude-fable-5-2 -> Fable 5.2, opus -> Opus. */
export function modelLabel(model: string): string {
    if (model.toLowerCase().startsWith('gpt-')) return `GPT-${model.slice(4).split('-').map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w)).join('-')}`;
    const f = modelFamily(model);
    if (!f) return model;
    const name = f.charAt(0).toUpperCase() + f.slice(1);
    const at = model.toLowerCase().indexOf(`${f}-`);
    if (at < 0) return name;
    const parts = model.slice(at + f.length + 1).split('-').filter((p) => p !== '' && p.length <= 2);
    return parts.length ? `${name} ${parts.join('.')}` : name;
}

/** The model a session runs, as a person reads it. */
export function sessionModel(s: Session): string {
    if (s.runModel) return modelLabel(s.runModel);
    return s.model ? modelLabel(s.model) : 'default';
}

/** A task for whoever coordinates at the time: it follows handovers. */
export const COORDINATOR = 'coordinator';

/** Who a task is for, as a person reads it. */
export function taskFor(to: string | null | undefined): string {
    return to === COORDINATOR ? 'the coordinator' : (to ?? '');
}

/** A Claude Code cloud session crew started through a runner's profile. */
export type CloudStart = {
    id: string;
    by: string;
    runner: string;
    profile: string;
    model: string;
    repo: string;
    task: number;
    title: string;
    status: 'queued' | 'starting' | 'started' | 'joined' | 'stopping' | 'left' | 'failed';
    at: number;
    updated: number;
    session: string;
    agent: string;
    error: string;
    project?: string;
};

/** A cloud session crew started, as a session in the list (its chat comes from the hub's "session"
 *  call with its c<n> id, which its own hooks feed). */
export function cloudAsSession(c: CloudStart): Session {
    const status = c.status === 'left' ? 'exited' : c.status === 'joined' ? 'cloud' : c.status === 'started' || c.status === 'queued' ? 'starting' : c.status;
    return {
        id: c.id, runner: c.runner, os: 'cloud', dir: c.repo, by: c.by, title: c.title, mode: '', model: c.model, profile: c.profile,
        agent: c.agent, status, claudeId: c.session, cost: 0, turns: 0, steps: 0, exit: c.error || (c.status === 'left' ? 'Left the crew' : ''),
        created: c.at, updated: c.updated, lines: [], nextLine: 1, role: 'cloud', project: c.project,
    } as Session;
}

/** A cloud session's page on claude.ai. */
export function cloudUrl(session: string): string {
    return session ? `https://claude.ai/code/session_${session.startsWith('cse_') ? session.slice(4) : session}` : '';
}
