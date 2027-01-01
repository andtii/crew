// The dashboard's state: one snapshot of the hub, refreshed whenever the feed says something
// changed, plus what the operator is looking at and typing. Every view reads from here.

import { signal, computed } from 'sigx';
import { MODEL_CHOICES, EFFORT_CHOICES, CODEX_EFFORT_CHOICES, codexModel, sessionEngine, profileEngine, type Engine, type ModelInfo, modelLabel,
    rpc,
    cloudAsSession, cloudUrl,
    OPERATOR,
    ended,
    type Agent,
    type Task,
    type CrewEvent,
    type Snapshot,
    type Runner,
    type Session,
    type Line,
    type ProfileRow,
    type Alert,
    type HandoffRecord,
    type LoginRecord,
    type Preview,
    RpcError,
    type PrRow, type CoordinatorSetup, type Memory, type Question, type Todo, type CloudStart, type HubInfo , type Stats, type Projects, type ProjectRow, type PrSync,
    vaultToken, keepVaultToken, deviceKey, keepDeviceKey, type SecretAsk, type Joint, type SecretInfo, type SecretState,
    type SetupPlan, type SetupDone, type ProjectPatch, type ProjectRepo, type Layout, type RepoPlace, type RepoAt, TreeRow, type Follow } from './api';
import { refsIn } from './util';
import { startPush } from './push';

// A project's own pages, and the ones every project shares.
export type View = 'home' | 'overview' | 'sessions' | 'tasks' | 'prs' | 'messages' | 'memory' | 'secrets' | 'settings' | 'fleet' | 'setup' | 'new';
export const PAGES: View[] = ['overview', 'sessions', 'tasks', 'prs', 'messages', 'memory', 'secrets', 'settings'];
export const VIEWS: View[] = ['home', ...PAGES, 'fleet', 'setup', 'new'];

export const st = signal({
    agents: [] as Agent[],
    tasks: [] as Task[],
    events: [] as CrewEvent[],
    repo: '',
    skew: 0, // hub clock minus ours
    connected: false,
    error: '',
    runners: [] as Runner[],
    sessions: [] as Session[],
    profiles: [] as ProfileRow[],
    alerts: [] as Alert[],
    handoffs: [] as HandoffRecord[],
    prs: [] as PrRow[],
    prsSyncedAt: 0,
    prsSyncNote: '',
    prSyncs: [] as PrSync[],
    repoAt: [] as RepoAt[],
    trees: [] as TreeRow[],
    loaded: false, // the first snapshot is in
    coordinatorSetup: null as CoordinatorSetup | null,
    cloudStarts: [] as CloudStart[],
    memories: [] as Memory[],
    questions: [] as Question[],
    secretAsks: [] as SecretAsk[],
    joints: [] as Joint[],
    contextLimit: 500000,
    coordinatorTodos: [] as Todo[],
    projects: [] as Projects, // none: the hub works as one
    signIn: false, // the hub wants a token this browser doesn't have
    publicUrl: '',
    previews: [] as Preview[],
    usagePolicy: null as { owner: boolean; at: number } | null,
    defaultModel: '', // the crew's default model ('' = each subscription's)
    defaultCodexModel: '', // the same for Codex sessions
    defaultEffort: '', // the crew's default reasoning effort ('' = Claude Code's)
    hub: null as HubInfo | null,
    pageBuild: null as string | null, // the hub build this page was loaded from (a new one: reload for its dashboard)
});

// What the operator is looking at.
// The session page's tabs (Chat is where it opens).
export type SessTab = 'chat' | 'preview' | 'details' | 'workers' | 'handoffs';

// The effort menus: "default" first, the crew's when one is set, else Claude Code's own (Codex:
// its own levels; the crew's default applies when Codex has it).
export function effortChoices(engine: Engine = 'claude', model = '', rows: ProfileRow[] = []): [string, string][] {
    const d = st.defaultEffort;
    const levels = engine === 'codex' ? codexEfforts(model, rows) : EFFORT_CHOICES;
    const crew = d && levels.some(([v]) => v === d);
    return [['', crew ? `Crew default (${levels.find(([v]) => v === d)?.[1] ?? d})` : 'Default effort'], ...levels];
}

// The models Codex logins list (their model/list), each once: `rows` or every Codex profile.
function codexCatalog(rows: ProfileRow[]): ModelInfo[] {
    const out: ModelInfo[] = [];
    for (const p of rows.length ? rows : st.profiles) {
        if (profileEngine(p) !== 'codex') continue;
        for (const m of p.models ?? []) if (!out.some((x) => x.id === m.id)) out.push(m);
    }
    return out;
}

// The efforts a Codex model takes, as its login lists them ('' = the default model); Codex's
// whole list when no login has said.
function codexEfforts(model: string, rows: ProfileRow[]): [string, string][] {
    const cat = codexCatalog(rows);
    const m = cat.find((x) => (model ? x.id === model : x.isDefault));
    if (!m || m.efforts.length === 0) return CODEX_EFFORT_CHOICES;
    return m.efforts.map((e): [string, string] => [e, CODEX_EFFORT_CHOICES.find(([v]) => v === e)?.[1] ?? e]);
}

// The model menus: "default" says what it means here, the crew's default model when one is set.
// Codex models differ by account: the menu has what its logins list (and what sessions ran).
export function modelChoices(engine: Engine = 'claude', rows: ProfileRow[] = []): [string, string][] {
    if (engine === 'codex') {
        const d = st.defaultCodexModel;
        const cat = codexCatalog(rows);
        if (cat.length) {
            const own = cat.find((m) => m.isDefault);
            const list: [string, string][] = cat.map((m) => [m.id, m.label]);
            if (d && !cat.some((m) => m.id === d)) list.push([d, modelLabel(d)]);
            return [['', d ? `Crew default (${modelLabel(d)})` : own ? `Default (${own.label})` : 'Default for the subscription'], ...list];
        }
        const seen = new Set<string>();
        for (const s of st.sessions) {
            if (sessionEngine(s) !== 'codex') continue;
            for (const m of [s.runModel ?? '', s.model]) if (m && codexModel(m)) seen.add(m);
        }
        if (d) seen.add(d);
        return [['', d ? `Crew default (${modelLabel(d)})` : 'Default for the subscription'], ...[...seen].sort().map((m): [string, string] => [m, modelLabel(m)])];
    }
    const d = st.defaultModel;
    return MODEL_CHOICES.map(([v, l]) => [v, v === '' && d ? `Crew default (${modelLabel(d)})` : l]);
}
export type FleetTab = 'shares' | 'machines' | 'members' | 'subs' | 'stats' | 'updates';
export const FLEET_TABS: FleetTab[] = ['shares', 'machines', 'members', 'subs', 'stats', 'updates'];

// Fleet > Stats: the hub's samples and day totals, read when the tab shows (and every minute).
export const stats = signal({ data: null as Stats | null, at: 0, loading: false });

export async function loadStats(force = false) {
    if (stats.loading || (!force && Date.now() - stats.at < 60000)) return;
    stats.loading = true;
    try {
        stats.data = await rpc<Stats>('stats');
        stats.at = Date.now();
    } catch {
        // the hub answers next time
    }
    stats.loading = false;
}

export const ui = signal({
    view: 'home' as View,
    project: '', // the project whose page is open ('' = Home, Fleet, or a page over all of them)
    sheet: '' as '' | 'projects' | 'more', // phones and tablets: the sheet that is open
    task: 0, // task id in the Tasks side panel (0: the new-task form)
    filter: '', // agent name the task board is narrowed to
    session: '', // session id in the Sessions detail pane
    sessScope: 'one' as 'one' | 'working' | 'ended' | 'all', // the list: this project, only who works, only ended ones, every project
    endedOpen: [] as string[], // projects whose ended sessions are unfolded in the list
    moving: false, // the open session is being moved to another project
    sessTab: 'chat' as SessTab, // the session page's tab: the chat first
    fleetTab: 'shares' as FleetTab, // the Fleet page's tab
    answering: 0, // Home: the question whose answers are open
    secretAsk: 0, // the secret request being answered
    msgFilter: 'all' as 'all' | 'handoff' | 'outside', // Messages: which ones
    memory: '', // Memory: the one that is open (its ref, velt/crew)
    showGone: false, // Fleet > Members: the agents not seen for half an hour too
    spawning: false, // the Sessions pane shows the start form
    prAll: false, // PRs: every open one, not only what is due
    compose: false, // narrow screens: the new-task form instead of the board
});

export const tr = signal({ id: '', lines: [] as Line[], last: 0 });
export const sp = signal({ at: '', here: false, on: '', dir: '', mode: '', model: '', effort: '', profile: '', prompt: '', repo: '', project: '', engine: 'claude' as Engine });
// The message box: its text, and images pasted or dropped into it (sent with the next message).
export type Pasted = { mediaType: string; data: string; preview: string };
export const talk = signal({ text: '', images: [] as Pasted[], busy: false, error: '' });

// An image as Claude should get it: at most 1568 px on its long edge (what it reads at full
// detail) and under the API's 5 MB; larger ones are scaled down (PNG stays PNG while it fits).
async function prepare(file: Blob): Promise<Pasted> {
    const url = URL.createObjectURL(file);
    try {
        const img = new Image();
        img.src = url;
        await img.decode();
        const max = 1568;
        const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const keep = scale === 1 && file.size < 3_500_000 && ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.type);
        let dataUrl: string;
        if (keep) {
            dataUrl = await new Promise<string>((ok, bad) => {
                const r = new FileReader();
                r.onload = () => ok(r.result as string);
                r.onerror = () => bad(r.error);
                r.readAsDataURL(file);
            });
        } else {
            const c = document.createElement('canvas');
            c.width = Math.round(img.naturalWidth * scale);
            c.height = Math.round(img.naturalHeight * scale);
            c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
            dataUrl = c.toDataURL('image/png');
            if (dataUrl.length > 3_500_000) dataUrl = c.toDataURL('image/jpeg', 0.85);
        }
        const comma = dataUrl.indexOf(',');
        const mediaType = dataUrl.slice(5, dataUrl.indexOf(';'));
        return { mediaType, data: dataUrl.slice(comma + 1), preview: dataUrl };
    } finally {
        URL.revokeObjectURL(url);
    }
}

export async function addImages(files: Blob[]) {
    const pics = files.filter((f) => f.type.startsWith('image/'));
    if (pics.length === 0) return false;
    for (const f of pics) {
        if (talk.images.length >= 6) {
            st.error = 'at most 6 images in one message';
            break;
        }
        try {
            talk.images = [...talk.images, await prepare(f)];
        } catch (e) {
            st.error = `cannot read that image: ${(e as Error).message}`;
        }
    }
    return true;
}

export function dropImage(i: number) {
    talk.images = talk.images.filter((_, k) => k !== i);
}

// Paste: images on the clipboard go into the message; text pastes as usual.
export async function onPaste(ev: ClipboardEvent) {
    const files = Array.from(ev.clipboardData?.items ?? [])
        .filter((it) => it.kind === 'file')
        .map((it) => it.getAsFile())
        .filter((f): f is File => f != null);
    if (files.some((f) => f.type.startsWith('image/'))) {
        ev.preventDefault();
        await addImages(files);
    }
}

export async function onDrop(ev: DragEvent) {
    const files = Array.from(ev.dataTransfer?.files ?? []);
    if (files.some((f) => f.type.startsWith('image/'))) {
        ev.preventDefault();
        await addImages(files);
    }
}
export const form = signal({ title: '', body: '', to: 'coordinator', os: '', tags: '', model: '', project: '', repo: '', links: '' });
// Fleet > Members: to anyone. A project's Messages page: to someone in it.
export const msg = signal({ to: 'all', text: '' });
export const pmsg = signal({ to: 'coordinator', text: '', busy: false });
// Signing a profile in again from here: the runner gets a link without opening a browser,
// you open it (any device), sign in, and paste the code claude.ai shows.
export const lg = signal({ key: '', id: '', url: '', status: '', note: '', code: '', deviceCode: '' });

const clock = signal({ now: Date.now() });
export const now = computed(() => clock.now + st.skew);

// ---------- derived ----------

// Narrowed to the project picked at the top (everything, without projects or with all of them).
export const inProject = (x: { project?: string }) => !ui.project || (x.project ?? '') === ui.project;
export const projectName = (id: string | undefined) => st.projects.find((p) => p.row.id === id)?.row.name ?? id ?? '';
/** What to label things with when several projects show at once. */
export const label = (x: { project?: string }) => (st.projects.length > 0 && !ui.project ? projectName(x.project) || 'no project' : '');
export const projectOf = (id: string | undefined): ProjectRow | undefined => st.projects.find((p) => p.row.id === id)?.row;
/** Those in use: an archived one is off the sidebar. */
export const openProjects = computed(() => st.projects.filter((p) => !p.row.archived));
export const agents = computed(() => st.agents.filter((a) => a.name !== OPERATOR && inProject(a)));
export const sessions = computed(() => st.sessions.filter(inProject));
export const cloudStarts = computed(() => st.cloudStarts.filter(inProject));
export const tasks = computed(() => st.tasks.filter(inProject));
export const activeAlerts = computed(() => {
    const rank = (a: Alert) => (a.severity === 'critical' ? 2 : a.severity === 'warning' ? 1 : 0);
    return st.alerts.filter((a) => a.resolvedAt === 0).sort((a, b) => Number(a.acked) - Number(b.acked) || rank(b) - rank(a) || b.lastAt - a.lastAt);
});
export const unackedAlerts = computed(() => activeAlerts.value.filter((a) => !a.acked));
export const liveRunners = computed(() => st.runners.filter((r) => now.value - r.lastSeen < 90000));
/** The repository a project's `#n` means: its own, else the hub's. */
export const repoOf = (project: string): string => (project ? projectOf(project)?.repo ?? '' : st.repo);
export const repo = computed(() => repoOf(ui.project));
/** Every repository of a project, the main one first ('' = all the projects'). */
export const reposOf = (project: string): ProjectRepo[] => {
    if (!project) {
        const all = st.projects.flatMap((p) => reposOf(p.row.id));
        return st.repo && !all.some((r) => sameRepo(r.repo, st.repo)) ? [{ repo: st.repo, follow: 'on' }, ...all] : all;
    }
    const p = projectOf(project);
    return !p ? [] : p.repos ?? (p.repo ? [{ repo: p.repo, follow: p.follow }] : []);
};
export const sameRepo = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const shortRepo = (repo: string) => repo.split('/').pop() ?? repo;
/** What stands before a repository's numbers in a project: '' for its main one, else its name. */
export const repoLabel = (repo: string, project = ui.project): string => {
    const all = reposOf(project);
    if (!repo || (project ? sameRepo(repo, repoOf(project)) : all.length < 2)) return '';
    return all.filter((r) => sameRepo(shortRepo(r.repo), shortRepo(repo))).length > 1 ? repo : shortRepo(repo);
};
/** A project's open pull requests, as far as the hub follows them. */
export const prsOf = (project: string): PrRow[] => {
    if (!project) return st.prs;
    const rs = reposOf(project).map((r) => r.repo.toLowerCase());
    return st.prs.filter((p) => rs.includes((p.repo || st.repo).toLowerCase()));
};
export const prs = computed(() => prsOf(ui.project));
export const duePrs = computed(() => prs.value.filter((p) => p.due));
// What happened in the picked project, and what concerns every one.
export const events = computed(() => st.events.filter((e) => !e.project || inProject(e)));
export const openTasks = computed(() => tasks.value.filter((t) => t.status === 'open'));
export const claimedTasks = computed(() => tasks.value.filter((t) => t.status === 'claimed'));
export const agentTasks = (name: string) => st.tasks.filter((t) => t.claimedBy === name && t.status === 'claimed');

/** A number on GitHub: "#12" of the project's main repository, "router#12" of another. */
export type GhRef = { key: string; label: string; repo: string; n: number };

const WORDS = /^(prs?|issues?|pull|gh|bug|fix(es|ed)?|close[sd]?)$/i;

/** The repository a name before "#n" means: the project's own, then one of another project here. */
function repoNamed(word: string, project: string): string {
    if (!word || WORDS.test(word)) return repoOf(project);
    if (word.includes('/')) return word;
    for (const list of [reposOf(project), reposOf('')]) {
        const hits = list.filter((r) => sameRepo(shortRepo(r.repo), word));
        if (hits.length === 1) return hits[0].repo;
    }
    return '';
}

// Task ids are not PR numbers; a "#n" in a task title could be either. Taken as GitHub refs
// only when a repo is configured, and never when the name before it is nobody's here: a link to
// the wrong repository is worse than none.
export function ghRefs(project: string, ...texts: (string | null | undefined)[]): GhRef[] {
    const out = new Map<string, GhRef>();
    for (const x of refsIn(...texts)) {
        const repo = repoNamed(x.word, project);
        if (!repo && x.word && !WORDS.test(x.word)) continue;
        const key = `${repo.toLowerCase()}#${x.n}`;
        if (!out.has(key)) out.set(key, { key, label: `${repoLabel(repo, project)}#${x.n}`, repo, n: x.n });
    }
    return [...out.values()];
}
export const ghUrl = (r: GhRef) => (r.repo ? `https://github.com/${r.repo}/issues/${r.n}` : '');
export const prUrl = (p: PrRow) => (p.repo || st.repo ? `https://github.com/${p.repo || st.repo}/pull/${p.number}` : '');

// Latest GitHub line per ref, so an agent's PR shows "PUSH", "MERGED", "QUEUE FAIL"...
export const ghByRef = computed(() => {
    const m = new Map<string, CrewEvent>();
    for (const e of events.value) {
        if (e.kind !== 'gh') continue;
        for (const r of ghRefs(e.project ?? '', e.text)) m.set(r.key, e);
    }
    return m;
});

// ---------- navigation ----------

// Addresses: #/home, #/p/<project>/<page>[/<what>], #/fleet/<tab>. A hub without projects, or a
// list over all of them, leaves the project out: #/sessions/s12.
export function hashFor(view: View, arg = '', project = ui.project): string {
    let of = PAGES.includes(view) ? project : '';
    // A session or a task opens in its own project.
    if (arg && view === 'sessions') of = projectOfWho(arg) ?? of;
    if (arg && view === 'tasks') of = st.tasks.find((t) => String(t.id) === arg)?.project ?? of;
    if (view === 'overview' && !of) return '#/home';
    return `#${of ? `/p/${encodeURIComponent(of)}` : ''}/${view}${arg ? `/${encodeURIComponent(arg)}` : ''}`;
}

/** The project of a session (s12, c3) or an agent's name; undefined when nobody is called that. */
export function projectOfWho(id: string): string | undefined {
    const s = st.sessions.find((x) => x.id === id || x.agent === id) ?? st.cloudStarts.find((x) => x.id === id || (x.agent !== '' && x.agent === id)) ?? st.agents.find((x) => x.name === id);
    return s ? s.project ?? '' : undefined;
}

function readHash() {
    const parts = location.hash.replace(/^#\/?/, '').split('/').map((x) => decodeURIComponent(x));
    let project = '';
    if (parts[0] === 'p') {
        project = parts[1] ?? '';
        parts.splice(0, 2);
        if (!parts[0]) parts[0] = 'overview';
    }
    let view: View = VIEWS.includes(parts[0] as View) ? (parts[0] as View) : 'home';
    const arg = parts[1] ?? '';
    if (!PAGES.includes(view)) project = '';
    if (!project && (view === 'overview' || view === 'settings')) view = 'home';
    if (ui.project !== project) {
        ui.project = project;
        if (project) expandProject(project, true);
        co.open = false;
        // What was being typed for the last project must not land in this one.
        typeIn('');
        sec.removing = '';
        ui.secretAsk = 0;
        mem.editing = '';
        ui.memory = '';
        ui.filter = '';
        ui.compose = false;
        ui.spawning = false;
        form.to = 'coordinator';
        pmsg.to = 'coordinator';
        // The last project's session isn't this one's: the page picks again (enter).
        if (!(view === 'sessions' && arg)) ui.session = '';
        if (ui.sessScope === 'working' || ui.sessScope === 'ended') ui.sessScope = 'one';
    }
    ui.sheet = '';
    ui.moving = false;
    ui.view = view;
    if (project && PAGES.includes(view)) rememberPlace(project, view, arg);
    if (view === 'sessions' && arg) pickSession(arg, true);
    if (view === 'tasks') ui.task = Number(arg) || 0;
    if (view === 'memory' && arg) ui.memory = arg;
    if (view === 'fleet') ui.fleetTab = FLEET_TABS.includes(arg as FleetTab) ? (arg as FleetTab) : 'shares';
    if (st.loaded) enter();
}

// What a page needs once the hub's snapshot is in: its own project, its drafts, its messages.
function enter() {
    if (ui.view === 'secrets') void loadSecrets();
    if (ui.project && !projectOf(ui.project)) return go('home');
    if (!ui.project && st.projects.length > 0) {
        const of = ui.view === 'sessions' && ui.session ? projectOfWho(ui.session) : ui.view === 'tasks' && ui.task ? st.tasks.find((t) => t.id === ui.task)?.project : '';
        if (of) {
            history.replaceState(history.state, '', hashFor(ui.view, ui.view === 'sessions' ? ui.session : String(ui.task), of));
            ui.project = of;
        }
    }
    // A session of another project (moved, or a stale pick) isn't shown here.
    if (ui.view === 'sessions' && ui.session && st.projects.length > 0) {
        const of = projectOfWho(ui.session);
        if (of !== undefined && of !== ui.project) ui.session = '';
    }
    // Wide screens show the list and one session: the one last open in this project while it is
    // still there, else the coordinator.
    if (ui.view === 'sessions' && !ui.session && !ui.spawning && window.innerWidth >= 900) {
        const last = lastSession()[ui.project] ?? '';
        const lead = coordinatorOf(ui.project);
        if (last && projectOfWho(last) === ui.project) pickSession(last, true);
        else if (lead) pickSession(lead.id, true);
    }
    if (ui.view === 'settings') openSettings();
    if (ui.view === 'setup') loadSetup();
    if (showsMessages()) loadMessages();
}

export function go(view: View, arg = '', project = ui.project) {
    const h = hashFor(view, arg, project);
    if (location.hash === h) readHash();
    else location.hash = h;
    window.scrollTo(0, 0);
}

// ---------- talking to the hub ----------

let refreshedAt = 0;
export async function refresh() {
    const s = await rpc<Snapshot>('snapshot');
    refreshedAt = Date.now();
    st.agents = s.agents;
    st.tasks = s.tasks;
    st.events = s.events;
    st.repo = s.repo;
    st.skew = s.now - Date.now();
    st.runners = s.runners ?? [];
    st.sessions = s.sessions ?? [];
    st.profiles = s.profiles ?? [];
    st.alerts = s.alerts ?? [];
    st.handoffs = s.handoffs ?? [];
    st.prs = s.prs ?? [];
    st.prsSyncedAt = s.prsSyncedAt ?? 0;
    st.prsSyncNote = s.prsSyncNote ?? '';
    st.coordinatorSetup = s.coordinatorSetup ?? null;
    st.cloudStarts = s.cloudStarts ?? [];
    st.memories = s.memories ?? [];
    st.questions = s.questions ?? [];
    st.secretAsks = s.secretAsks ?? [];
    st.joints = s.joints ?? [];
    if (ui.view === 'secrets' || st.secretAsks.some((a) => a.status === 'open')) void loadSecrets();
    st.contextLimit = s.contextLimit ?? 500000;
    st.coordinatorTodos = s.coordinatorTodos ?? [];
    st.projects = s.projects ?? [];
    st.prSyncs = s.prSyncs ?? [];
    st.repoAt = s.repoAt ?? [];
    st.trees = s.trees ?? [];
    st.publicUrl = s.publicUrl ?? '';
    st.previews = s.previews ?? [];
    st.defaultModel = s.defaultModel ?? '';
    st.usagePolicy = s.usagePolicy ?? null;
    st.defaultCodexModel = s.defaultCodexModel ?? '';
    st.defaultEffort = s.defaultEffort ?? '';
    st.hub = s.hub ?? null;
    if (st.pageBuild === null && s.hub) st.pageBuild = s.hub.build;
    if (!st.loaded) {
        st.loaded = true;
        enter();
    } else if (showsMessages()) {
        loadMessages();
    }
    return s.last;
}

let stopped = false;
let pushStarted = false;
async function loop() {
    let last = 0;
    while (!stopped) {
        try {
            if (!st.connected) {
                last = await refresh();
                if (st.signIn || !pushStarted) void startPush();
                pushStarted = true;
                st.signIn = false;
            }
            st.connected = true;
            st.error = '';
            const p = await rpc<{ events: CrewEvent[]; last: number }>('feed', { since: last, wait: 25 });
            // With nothing happening too: who is there goes by when they were last seen, so a page
            // that keeps an old list calls every machine and session gone after a while.
            if (p.events.length > 0 || Date.now() - refreshedAt > 40000) last = await refresh();
        } catch (e) {
            st.connected = false;
            st.signIn = e instanceof RpcError && e.status === 401;
            st.error = st.signIn ? '' : (e as Error).message;
            await new Promise((r) => setTimeout(r, 3000));
        }
    }
}

function save(key: string, value: string) {
    try {
        localStorage.setItem(key, value);
    } catch {
        // no storage
    }
}

function load(key: string): string {
    try {
        return localStorage.getItem(key) ?? '';
    } catch {
        return '';
    }
}

/** The sessions in it can write to their own project only again. */
export async function endGroup(name: string) {
    if (confirm(`End the group ${name}? Its sessions can then write only within their own project.`) && (await act('joint-drop', { name, names: [] }))) await refresh();
}

export async function act(op: string, args: Record<string, unknown>) {
    try {
        await rpc(op, args);
        st.error = '';
        return true;
    } catch (e) {
        st.error = (e as Error).message;
        return false;
    }
}

// Opening a preview: which form is being typed in, and whether one is on its way.
export const pv = signal({ at: '', port: '', busy: false });

export async function openPreview(on: string, session: string, port: number) {
    pv.busy = true;
    if (await act('preview-open', { on, session, port })) pv.port = '';
    pv.busy = false;
    await refresh();
}

export async function ackAlert(id: number) {
    await act('alert-ack', { id });
    await refresh();
}

export async function ackAll() {
    for (const a of unackedAlerts.value) await act('alert-ack', { id: a.id });
    await refresh();
}

// ---------- tasks ----------

/** The form's "a new session" choice: the task is posted and a session is started for it. */
export const NEW_SESSION = '__new__';

export async function post(ev: Event) {
    ev.preventDefault();
    if (!form.title.trim()) return;
    const fresh = form.to === NEW_SESSION;
    const lead = form.to === 'coordinator';
    try {
        const t = await rpc<Task>('post', {
            title: form.title,
            body: form.body,
            repo: reposOf(ui.project || form.project).some((r) => r.repo === form.repo) ? form.repo : '',
            // Yours until the session for it runs, so nobody else takes it meanwhile.
            to: fresh ? OPERATOR : form.to,
            os: lead ? '' : form.os,
            tags: lead || fresh ? [] : form.tags.split(',').map((x) => x.trim()).filter(Boolean),
            model: form.model,
            project: ui.project || form.project,
            links: form.links.split(/[\s,]+/).filter(Boolean),
        });
        st.error = '';
        form.title = '';
        form.body = '';
        form.links = '';
        ui.compose = false;
        if (fresh) await startForTask(t);
        await refresh();
    } catch (e) {
        st.error = (e as Error).message;
    }
}

/** Starts a session for an open task, on any machine and subscription with room. */
export async function startForTask(t: Task) {
    const s = await spawnAsking({ task: t.id, profile: 'any', ...(t.os ? { os: t.os } : {}) });
    if (s) {
        await refresh();
        go('sessions', s.id);
    }
}

export async function send(ev: Event) {
    ev.preventDefault();
    if (!msg.text.trim()) return;
    if (await act('send', { to: msg.to, text: msg.text })) msg.text = '';
}

// ---------- a project's messages ----------

export const said = signal({ project: '', list: [] as CrewEvent[], loaded: false });

/** Crew has no chat of a session it didn't start: its page shows the messages instead. */
const notStarted = (id: string) => id !== '' && !st.sessions.some((s) => s.id === id) && !st.cloudStarts.some((c) => c.id === id);

const showsMessages = () => ['home', 'overview', 'messages'].includes(ui.view) || (ui.view === 'sessions' && notStarted(ui.session));

export async function loadMessages() {
    const project = ui.project;
    try {
        const list = await rpc<CrewEvent[]>('messages', { project: project || 'all' });
        if (project === ui.project) said.$set({ project, list, loaded: true });
    } catch {
        // a hub without this call: the page says there are none
        if (project === ui.project) said.$set({ project, list: [], loaded: true });
    }
}

export async function sendToProject(ev: Event) {
    ev.preventDefault();
    if (!pmsg.text.trim() || pmsg.busy) return;
    pmsg.busy = true;
    if (await act('send', { to: pmsg.to, text: pmsg.text, project: ui.project })) {
        pmsg.text = '';
        await loadMessages();
    }
    pmsg.busy = false;
}

// ---------- sessions ----------

// Follow the end of the transcript: where you were at (or near) the bottom, new lines keep you
// there; scrolled up to read, you stay put. The transcript scrolls in its own box on wide screens
// and with the page on phones, so both are checked.
function atBottom(): { box: boolean; page: boolean } {
    const near = (gap: number) => gap < 80;
    const el = document.querySelector('.transcript') as HTMLElement | null;
    const doc = document.documentElement;
    return {
        box: el != null && near(el.scrollHeight - el.scrollTop - el.clientHeight),
        page: near(doc.scrollHeight - window.scrollY - window.innerHeight),
    };
}

export function toBottom(was: { box: boolean; page: boolean } = { box: true, page: true }) {
    // Two frames: the first lets a tab that just opened render its transcript.
    requestAnimationFrame(() => requestAnimationFrame(() => {
        const el = document.querySelector('.transcript') as HTMLElement | null;
        if (el == null) return;
        const ownScroll = el.scrollHeight > el.clientHeight + 1;
        if (ownScroll && was.box) el.scrollTop = el.scrollHeight;
        if (!ownScroll && was.page) window.scrollTo(0, document.documentElement.scrollHeight);
    }));
}

// The selected session's transcript: new lines every 1.5 s while it runs. One request at a time:
// two in flight asked from the same line and both appended what came after it, so with a slow hub
// every line (a message just sent most visibly) showed two or more times. A call while one runs
// makes it look once more when it is done; and only lines past the last one shown are added.
let following = false;
let followAgain = false;

export async function follow() {
    if (following) {
        followAgain = true;
        return;
    }
    following = true;
    try {
        do {
            followAgain = false;
            await followOnce();
        } while (followAgain);
    } finally {
        following = false;
    }
}

async function followOnce() {
    const id = ui.session;
    // One crew didn't start is in the list too: there is no transcript of it.
    if (!id || (st.loaded && notStarted(id))) return;
    if (tr.id !== id) tr.$set({ id, lines: [], last: 0 });
    try {
        const s = await rpc<Session>('session', { session: id, since: tr.last });
        if (tr.id !== id) return;
        const fresh = s.lines.filter((l) => l.n > tr.last);
        if (fresh.length > 0) {
            const first = tr.lines.length === 0;
            const was = atBottom();
            tr.lines = [...tr.lines, ...fresh].slice(-400);
            tr.last = fresh[fresh.length - 1].n;
            toBottom(first ? { box: true, page: true } : was);
        }
    } catch (e) {
        // Asked before the snapshot said whether crew started it.
        if (notStarted(id)) return;
        st.error = (e as Error).message;
    }
}

export function backToSessions() {
    ui.spawning = false;
    if (window.innerWidth < 900) ui.session = '';
    go('sessions');
}

// Where you were in each project, kept in the browser: the page and what was open on it, and
// the session last open there. Going to a project brings you back to it.
type Place = { view: View; arg: string };

function stored<T>(key: string): Record<string, T> {
    try {
        const v = JSON.parse(load(key) || '{}');
        return v && typeof v === 'object' ? (v as Record<string, T>) : {};
    } catch {
        return {};
    }
}

const lastSession = () => stored<string>('crew.lastSession');

function rememberSession(id: string) {
    const of = projectOfWho(id);
    if (of === undefined) return;
    const m = lastSession();
    if (m[of] === id) return;
    m[of] = id;
    save('crew.lastSession', JSON.stringify(m));
}

// The sidebar's projects that show their pages: several can be open at once, kept in the
// browser; the project you go to opens there too.
export const navOpen = signal({ ids: (() => { try { const v = JSON.parse(load('crew.navOpen') || '[]'); return Array.isArray(v) ? (v as string[]) : []; } catch { return [] as string[]; } })() });

export function expandProject(id: string, open: boolean) {
    if (navOpen.ids.includes(id) === open) return;
    navOpen.ids = open ? [...navOpen.ids, id] : navOpen.ids.filter((x) => x !== id);
    save('crew.navOpen', JSON.stringify(navOpen.ids));
}

function rememberPlace(project: string, view: View, arg: string) {
    const m = stored<Place>('crew.lastPlace');
    const was = m[project];
    if (was && was.view === view && was.arg === arg) return;
    m[project] = { view, arg };
    save('crew.lastPlace', JSON.stringify(m));
}

/** Where going to `project` takes you: the page you were last on there, with what was open on it
 *  while it is still there (its session, its task); its overview the first time. */
export function placeIn(project: string): Place {
    const p = stored<Place>('crew.lastPlace')[project];
    if (!p || !PAGES.includes(p.view)) return { view: 'overview', arg: '' };
    if (p.view === 'sessions') {
        const id = p.arg || lastSession()[project] || '';
        return { view: 'sessions', arg: id && projectOfWho(id) === project ? id : '' };
    }
    if (p.view === 'tasks' && p.arg) {
        const t = st.tasks.find((x) => String(x.id) === p.arg);
        return { view: 'tasks', arg: t && (t.project ?? '') === project ? p.arg : '' };
    }
    return p;
}

export function pickSession(id: string, keep = false) {
    rememberSession(id);
    if (ui.session === id && keep) return;
    ui.session = id;
    ui.spawning = false;
    ui.moving = false;
    tr.$set({ id: '', lines: [], last: 0 });
    follow();
}

// ---------- the coordinator ----------

// The live coordinator (the picked project's): the newest session with the role that isn't on its way out.
export function coordinatorOf(project: string): Session | null {
    const live = st.sessions.filter((s) => (s.project ?? '') === project && s.role === 'coordinator' && !ended(s) && s.status !== 'stopping');
    return live.length > 0 ? live[live.length - 1] : null;
}
export const coordinator = computed(() => coordinatorOf(ui.project));

// How its last one was started, and what it has not followed up.
export const coordinatorSetup = computed(() => (ui.project ? st.projects.find((p) => p.row.id === ui.project)?.row.setup ?? null : st.coordinatorSetup));
export const coordinatorTodos = computed(() => (ui.project ? st.projects.find((p) => p.row.id === ui.project)?.todos ?? [] : st.coordinatorTodos));

// The start form, filled from how the last one was started.
export const co = signal({ open: false, on: '', dir: '', profile: 'any', model: '', prompt: '', tags: 'maintainer,github', busy: false, keep: true });

export function openCoordinatorForm() {
    const s = coordinatorSetup.value;
    co.on = s?.runner ?? liveRunners.value[0]?.name ?? '';
    // A folder that doesn't look like a path (damaged on the hub) is left empty: the runner's first root.
    co.dir = s?.dir && /^(\/|~|[A-Za-z]:[\\/])/.test(s.dir) ? s.dir : '';
    co.profile = s?.profile || 'any';
    co.prompt = s?.prompt ?? '/maintain';
    co.tags = (s?.tags ?? ['maintainer', 'github']).join(',');
    co.keep = s ? (s.keep ?? false) : true;
    co.open = true;
}

export async function startCoordinator(ev?: Event) {
    ev?.preventDefault();
    if (co.busy) return;
    co.busy = true;
    try {
        const s = await rpc<Session>('spawn', {
            on: co.on, force: true, dir: co.dir, profile: co.profile, model: co.model, text: co.prompt, title: 'coordinator',
            role: 'coordinator', tags: co.tags.split(',').map((t) => t.trim()).filter((t) => t !== ''), keep: co.keep, project: ui.project,
        });
        co.open = false;
        st.error = '';
        await refresh();
        go('sessions', s.id);
    } catch (e) {
        st.error = (e as Error).message;
    } finally {
        co.busy = false;
    }
}

// Start the coordinator again exactly as last time, in one click.
export async function restartCoordinator() {
    openCoordinatorForm();
    await startCoordinator();
}

// The coordinator that ran last, when its conversation can go on: it has ended, and its machine is up.
export function lastCoordinator(project: string): Session | null {
    const all = st.sessions.filter((s) => s.role === 'coordinator' && (s.project ?? '') === project);
    const s = all.sort((a, b) => b.created - a.created)[0];
    return s && ended(s) && s.claudeId && liveRunners.value.some((r) => r.name === s.runner) ? s : null;
}

export async function resumeCoordinator(s: Session) {
    if (co.busy) return;
    co.busy = true;
    if (await act('say', { session: s.id, text: 'Carry on as the coordinator: see what is in flight (crew sessions, crew tasks), and resume the sessions of yours that stopped with you.' })) {
        await refresh();
        go('sessions', s.id);
    }
    co.busy = false;
}

// ---------- decisions ----------

// For you: open and not with a coordinator. With a coordinator: shown, but not yours yet.
export const openQuestions = computed(() => st.questions.filter((q) => q.status === 'open' && !q.to && inProject(q)).sort((a, b) => a.at - b.at));
export const withLead = computed(() => st.questions.filter((q) => q.status === 'open' && !!q.to && inProject(q)));
export const other = signal({ id: 0, text: '', busy: 0 });

/** Sessions an answer can go to as your own word: those it was asked for, and those it names. */
export function tellable(q: Question): Session[] {
    if (q.relay || q.share || q.tidy) return [];
    const said = [q.question, ...q.options.flatMap((o) => [o.label, o.description])].join(' ');
    const named = new Set(said.match(/\b(?:s\d+|c\d+|cloud-\w+)\b/g) ?? []);
    const clouds = st.cloudStarts.filter((c) => c.status === 'joined' && c.agent).map(cloudAsSession);
    return [...st.sessions, ...clouds].filter((s) => !ended(s) && (s.project ?? '') === (q.project ?? '') && s.agent !== q.from && (q.forWhom?.includes(s.agent) || named.has(s.id) || named.has(s.agent)));
}

/** The cloud start a name belongs to, as the hub finds it (cloudOf in src/fleet.velt): by its c<n>, by
 *  its session's page, else the newest with that name. Two may have had one name, and one may have
 *  taken another since it started. */
function cloudOf(name: string): CloudStart | undefined {
    const bare = (x: string) => x.match(/(?:session_|cse_)(\w+)/)?.[1] ?? '';
    const page = bare(st.agents.find((a) => a.name === name)?.link ?? '');
    const all = [...st.cloudStarts].reverse();
    return all.find((c) => c.id === name) ?? (page ? all.find((c) => bare(c.session) === page) : undefined) ?? all.find((c) => c.agent !== '' && c.agent === name);
}

/** The pages of the cloud sessions that got your answer. Crew reaches them only with `claude -p --cloud`,
 *  and Claude Code tells the session that such a message is no approval of yours: where it needs one
 *  (its safety check refused a step), you say it on its own page. */
export function cloudPages(q: Question): { id: string; url: string }[] {
    if (q.answeredBy !== 'operator' || q.status !== 'answered' || q.relay || q.share || q.tidy) return [];
    const starts = [q.from, ...(q.forWhom ?? [])].map(cloudOf);
    return starts
        .filter((c, i): c is CloudStart => !!c && c.status === 'joined' && !!c.session && (c.project ?? '') === (q.project ?? '') && starts.indexOf(c) === i)
        .map((c) => ({ id: c.id, url: cloudUrl(c.session) }));
}

/** What you paste there: the question goes with it, so that "Yes" says to what. */
export const ownWord = (q: Question) => `My answer to q${q.id}: ${q.answer}\n\nThe question was: ${q.question}`;
export const gave = signal({ id: 0, note: '' }); // the answer just given, for the note about its page

export async function copyOwnWord(q: Question) {
    gave.id = q.id;
    try {
        await navigator.clipboard.writeText(ownWord(q));
        gave.note = 'Copied: paste it there and send it.';
    } catch {
        gave.note = "The browser didn't allow copying: write your answer there yourself.";
    }
}

const tells = signal({ on: {} as Record<string, boolean> });
/** Ticked from the start only where it was asked for: a session that is merely named is yours to tick. */
export const tellOn = (q: Question, agent: string) => tells.on[`${q.id} ${agent}`] ?? q.forWhom?.includes(agent) ?? false;
export const setTell = (q: Question, agent: string, on: boolean) => (tells.on = { ...tells.on, [`${q.id} ${agent}`]: on });

export async function answerQuestion(id: number, choice: number, text = '') {
    if (other.busy) return;
    other.busy = id;
    const q = st.questions.find((x) => x.id === id);
    const to = q ? tellable(q) : [];
    const ids = q && to.length > 0 ? { ids: to.filter((s) => tellOn(q, s.agent)).map((s) => s.agent) } : {};
    if (await act('answer', { id, choice, text, ...ids })) {
        if (other.id === id) {
            other.id = 0;
            other.text = '';
        }
        gave.id = id;
        gave.note = '';
        await refresh();
    }
    other.busy = 0;
}

// ---------- the secret store ----------

export const sec = signal({
    loaded: false,
    setUp: false,
    open: false, // unlocked, in this tab
    broken: '',
    since: 0,
    list: [] as SecretInfo[],
    busy: false,
    pass: '',
    again: '',
    adding: '', // the row being typed in: "ask:<id>", "new", or "<project>/<name>"
    project: '', // whose it will be: the page may change under the form
    name: '',
    value: '',
    note: '',
    removing: '',
});

/** Whether what is typed here reaches the hub encrypted, or stays on this machine. */
export const safeLine = () => window.isSecureContext;

export async function loadSecrets() {
    const sent = vaultToken();
    try {
        const s = await rpc<SecretState>('secret-list', { project: '*' });
        // Asked before an unlock and answered after it: it says nothing about now.
        if (sent !== vaultToken()) return;
        if (!s.open && sent) keepVaultToken('');
        Object.assign(sec, { loaded: true, setUp: s.setUp, open: s.open, broken: s.broken, since: s.since, list: s.secrets });
    } catch (e) {
        // A hub from before the store: nothing to show.
        sec.loaded = false;
    }
}

async function secretAct(op: string, args: Record<string, unknown>): Promise<boolean> {
    if (sec.busy) return false;
    sec.busy = true;
    const done = await act(op, args);
    sec.busy = false;
    await refresh();
    await loadSecrets();
    return done;
}

/** Opens the store in this tab with the passphrase, or starts it with a new one. */
export async function openStore(isNew: boolean) {
    if (sec.busy) return;
    if (isNew && sec.pass !== sec.again) {
        st.error = 'The two passphrases differ.';
        return;
    }
    sec.busy = true;
    try {
        const r = await rpc<{ token: string; device: string }>(isNew ? 'secret-setup' : 'secret-unlock', { secret: sec.pass, grant: deviceKey() });
        keepVaultToken(r.token);
        keepDeviceKey(r.device);
        st.error = '';
        sec.pass = '';
        sec.again = '';
    } catch (e) {
        st.error = (e as Error).message;
    }
    sec.busy = false;
    await loadSecrets();
}

export async function lockStore() {
    await secretAct('secret-lock', {});
    keepVaultToken('');
    sec.open = false;
}

export function typeIn(what: string, project = '', name = '', note = '') {
    // One form at a time: they share what is typed.
    if (!what.startsWith('ask:')) ui.secretAsk = 0;
    sec.adding = what;
    sec.project = project;
    sec.name = name;
    sec.value = '';
    sec.note = note;
}

export async function putSecret() {
    // What a copied line brings along isn't part of the key; a key of several lines stays as it is.
    const one = sec.value.trim();
    const value = one.includes('\n') ? sec.value : one;
    if (await secretAct('secret-put', { project: sec.project, name: sec.name.trim(), secret: value, text: sec.note })) typeIn('');
}

export async function removeSecret(project: string, name: string) {
    if (await secretAct('secret-remove', { project, name })) sec.removing = '';
}

export const decideSecret = (id: number, mode: 'once' | 'session' | 'no') => secretAct('secret-decide', { id, mode });

// ---------- memories ----------

// As the hub names them: velt/crew with projects (shared/owner for the ones all share), crew without.
export const memoryRef = (m: { name: string; project?: string }) => (st.projects.length === 0 ? m.name : `${m.project || 'shared'}/${m.name}`);
// The ones to show: each shown project's two, written or not, and what else there is.
export const memoryRefs = computed(() => {
    const of = st.projects.length === 0 ? [''] : st.projects.map((p) => p.row.id).filter((id) => !ui.project || id === ui.project);
    const main = of.flatMap((project) => ['crew', 'coordinator'].map((name) => memoryRef({ name, project })));
    const rest = st.memories.filter((m) => !m.project || inProject(m)).map(memoryRef).filter((r) => !main.includes(r));
    return [...main, ...rest];
});
export const mem = signal({ editing: '', text: '', busy: false, name: '', copying: false, was: null as Memory | null });
/** The page's "New memory" form. */
export const NEW_MEMORY = '__new__';

export function editMemory(name: string) {
    mem.editing = name;
    mem.text = st.memories.find((m) => memoryRef(m) === name)?.text ?? '';
}

export async function saveMemory(ev?: Event) {
    ev?.preventDefault();
    if (!mem.editing || mem.busy) return;
    mem.busy = true;
    const fresh = mem.editing === NEW_MEMORY;
    const title = fresh ? memoryRef({ name: mem.name.trim(), project: ui.project }) : mem.editing;
    if (fresh && !mem.name.trim()) st.error = 'give the memory a name';
    else if (fresh && st.memories.some((m) => memoryRef(m) === title)) st.error = `there is a memory ${title} already`;
    else if (await act('memory-set', { title, text: mem.text })) {
        mem.editing = '';
        ui.memory = title;
        await refresh();
    }
    mem.busy = false;
}

/** The text before a memory's last rewrite, which the snapshot leaves out. */
export async function showBefore(m: Memory) {
    try {
        mem.was = await rpc<Memory>('memory', { title: memoryRef(m) });
        st.error = '';
    } catch (e) {
        st.error = (e as Error).message;
    }
}

export async function bringBack(m: Memory) {
    if (mem.busy || !mem.was?.was) return;
    mem.busy = true;
    if (await act('memory-set', { title: memoryRef(m), text: mem.was.was })) {
        mem.was = null;
        await refresh();
    }
    mem.busy = false;
}

export async function copyMemoryTo(m: Memory, to: string) {
    mem.copying = false;
    if (to && (await act('memory-copy', { title: m.name, from: m.project ?? '', to }))) await refresh();
}

// ---------- projects ----------

// The settings page's draft: a copy of the project, saved as a whole.
export const set = signal({
    id: '', name: '', repo: '', follow: 'on' as Follow, repos: [] as ProjectRepo[], places: [] as RepoPlace[], layout: { folder: '', main: '', tree: '', branch: '' } as Layout, dirs: [] as string[], between: 'coordinators', shares: {} as Record<string, number>, some: false, profiles: [] as string[],
    model: '', mode: '', cloudRepo: '', routine: false, coOn: '', coDir: '', coProfile: '', coPrompt: '', coKeep: false, busy: false, saved: 0,
});

export function openSettings() {
    const p = projectOf(ui.project);
    if (!p) return;
    const c = p.setup;
    set.$set({
        id: p.id, name: p.name, repo: p.repo, follow: p.follow, repos: reposOf(p.id).slice(p.repo ? 1 : 0).map((r) => ({ ...r })), places: (p.places ?? []).map((x) => ({ ...x })), layout: { folder: '', main: '', tree: '', branch: '', ...p.layout }, dirs: [...p.dirs], between: p.between, shares: Object.fromEntries(p.shares.map((s) => [s.runner, s.max])),
        some: p.profiles.length > 0, profiles: [...p.profiles], model: p.model, mode: p.mode, cloudRepo: p.cloudRepo, routine: p.routine ?? false,
        coOn: c?.runner ?? '', coDir: c?.dir ?? '', coProfile: c?.profile ?? '', coPrompt: c?.prompt ?? '', coKeep: c?.keep ?? false, busy: false, saved: 0,
    });
}

export async function saveSettings(ev?: Event) {
    ev?.preventDefault();
    const p = projectOf(set.id);
    if (!p || set.busy) return;
    set.busy = true;
    const patch: ProjectPatch = {
        name: set.name, repo: set.repo.trim(), repos: set.repos.map((r) => ({ repo: r.repo.trim(), follow: r.follow })).filter((r) => r.repo), places: set.places.filter((x) => x.dir.trim()), layout: { ...set.layout }, dirs: set.dirs.map((d) => d.trim()).filter(Boolean), between: set.between, follow: set.follow,
        shares: Object.entries(set.shares).filter(([, max]) => max > 0).map(([runner, max]) => ({ runner, max })),
        profiles: set.some ? [...set.profiles] : [], model: set.model, mode: set.mode, cloudRepo: set.cloudRepo.trim(), routine: set.routine,
    };
    if (set.coOn && set.coPrompt.trim()) {
        patch.setup = { ...(p.setup ?? { tags: ['maintainer', 'github'] }), runner: set.coOn, dir: set.coDir.trim(), profile: set.coProfile, prompt: set.coPrompt, keep: set.coKeep } as CoordinatorSetup;
    }
    const ok = await act('project-set', { project: set.id, patch });
    set.busy = false;
    if (ok) {
        await refresh();
        openSettings();
        set.saved = Date.now();
    }
}

export async function archiveProject(id: string, on: boolean) {
    if (on && !confirm(`Archive ${projectName(id)}? Its coordinator stops and it leaves the sidebar. Its memories, tasks and history stay, and you can bring it back from Fleet.`)) return;
    if (await act('project-archive', { project: id, keep: on })) {
        await refresh();
        go(on ? 'home' : 'overview', '', id);
    }
}

export async function moveWho(who: string, to: string) {
    ui.moving = false;
    if (!to || !(await act('project-move', { session: who, project: to }))) return;
    await refresh();
    if (ui.view === 'sessions') go('sessions', ui.session);
}

// The New project page.
export const np = signal({ repo: '', repos: [] as ProjectRepo[], name: '', dirs: {} as Record<string, string>, from: '', lead: false, on: '', prompt: '', busy: false });

export function newProject(repo = '', name = '', dir = '', runner = '') {
    np.$set({ repo, repos: [], name, dirs: dir && runner ? { [runner]: dir } : {}, from: '', lead: false, on: '', prompt: '', busy: false });
    go('new');
}

/** "velt" from "Velt", as a project's id. */
export const idFor = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 31);

export async function createProject(ev: Event) {
    ev.preventDefault();
    if (np.busy) return;
    const name = np.name.trim() || np.repo.trim().replace(/\.git$/, '').split('/').pop() || '';
    const id = idFor(name);
    if (!id) {
        st.error = 'a project needs a repository or a name';
        return;
    }
    np.busy = true;
    const dirs = Object.values(np.dirs).map((d) => d.trim()).filter(Boolean);
    if (await act('project-add', { title: id, text: np.name.trim() || name, repo: np.repo.trim(), repos: np.repos.map((r) => ({ repo: r.repo.trim(), follow: r.follow })).filter((r) => r.repo), dirs, from: np.from })) {
        await refresh();
        if (np.lead) {
            const on = np.on || Object.keys(np.dirs).find((r) => np.dirs[r].trim()) || liveRunners.value[0]?.name || '';
            await spawnAsking({
                on, dir: (np.dirs[on] ?? '').trim(), profile: 'any', role: 'coordinator', title: 'coordinator', tags: ['maintainer', 'github'], keep: true, project: id,
                text: np.prompt.trim() || defaultLead(np.name.trim() || name),
            });
            await refresh();
        }
        go('overview', '', id);
    }
    np.busy = false;
}

export const defaultLead = (name: string) =>
    `You are the coordinator of the ${name} project. Read crew memory coordinator, see what is in flight (crew sessions, crew tasks, crew prs), and carry on.`;

// Sorting a hub that worked as one into projects: the hub suggests, you change it here, it moves
// everything in one step.
export const setup = signal({ plan: null as SetupPlan | null, loading: false, error: '', edit: '', done: null as SetupDone | null });

export async function loadSetup() {
    if (setup.loading) return;
    setup.loading = true;
    setup.edit = '';
    setup.done = null;
    try {
        setup.plan = await rpc<SetupPlan>('setup-plan');
        setup.error = '';
    } catch (e) {
        setup.error = (e as Error).message;
    }
    setup.loading = false;
}

export async function applySetup() {
    const plan = setup.plan;
    if (!plan || setup.loading) return;
    setup.loading = true;
    try {
        const done = await rpc<SetupDone>('setup-apply', { setup: plan });
        st.error = '';
        await refresh();
        setup.done = done;
        if (done.problems.length === 0) go('home');
    } catch (e) {
        st.error = (e as Error).message;
    }
    setup.loading = false;
}

export async function forgetRunner(name: string) {
    if (confirm(`Take ${name} off the list? It comes back by itself if its runner starts again.`) && (await act('forget-runner', { on: name }))) await refresh();
}

/** Starts a session; when the hub refuses for a reason you can override (a share, a full machine), it asks you. */
export async function spawnAsking(args: Record<string, unknown>): Promise<Session | null> {
    try {
        const s = await rpc<Session>('spawn', args);
        st.error = '';
        return s;
    } catch (e) {
        const why = (e as Error).message;
        if (e instanceof RpcError && e.status === 409 && why.includes('--force') && !args.force) {
            const short = why.split(/; (?:start it anyway|crew |--force)/)[0];
            if (confirm(`${short[0].toUpperCase()}${short.slice(1)}.\n\nStart it anyway?`)) return spawnAsking({ ...args, force: true });
            return null;
        }
        st.error = why;
        return null;
    }
}

export async function spawnSession(ev: Event) {
    ev.preventDefault();
    if (!sp.prompt.trim()) return;
    if (sp.on === CLOUD) {
        // A Claude Code cloud session: a runner with that profile starts it; it joins the crew.
        try {
            await rpc<CloudStart>('cloud-spawn', { text: sp.prompt, model: sp.model, profile: sp.profile || 'any', repo: sp.repo, project: ui.project || sp.project });
            sp.prompt = '';
            st.error = '';
            await refresh();
            backToSessions();
        } catch (e) {
            st.error = (e as Error).message;
        }
        return;
    }
    const inRepo = sp.at !== '' && reposOf(ui.project || sp.project).some((r) => r.repo === sp.at);
    const s = await spawnAsking({ on: sp.on, dir: inRepo ? '' : sp.dir, repo: inRepo ? sp.at : '', here: inRepo && sp.here, mode: sp.mode, model: sp.model, effort: sp.effort, profile: sp.profile, text: sp.prompt, project: ui.project || sp.project, engine: sp.engine });
    if (!s) return;
    sp.prompt = '';
    await refresh();
    go('sessions', s.id);
}

export async function sayToSession(ev: Event) {
    ev.preventDefault();
    if ((!talk.text.trim() && talk.images.length === 0) || !ui.session || talk.busy) return;
    talk.busy = true;
    const images = talk.images.map((im) => ({ mediaType: im.mediaType, data: im.data }));
    // A failed send says so here, by the box (the hub may be restarting): the text stays.
    try {
        await rpc('say', { session: ui.session, text: talk.text, images });
        talk.text = '';
        talk.images = [];
        talk.error = '';
    } catch (e) {
        talk.error = (e as Error).message || 'the hub did not answer';
    }
    talk.busy = false;
    await follow();
    toBottom();
}

// ---------- profiles ----------

async function pollLogin(id: string, from: string, secs: number) {
    for (let i = 0; i < secs; i++) {
        const l = await rpc<LoginRecord>('login', { session: id });
        lg.status = l.status;
        lg.url = l.url;
        lg.note = l.note;
        lg.deviceCode = l.code ?? '';
        if (l.status !== from) return;
        await new Promise((r) => setTimeout(r, 1000));
    }
}

export async function signIn(p: ProfileRow) {
    try {
        const l = await rpc<LoginRecord>('profile-login', { on: p.runner, profile: p.name });
        lg.$set({ key: `${p.runner}/${p.name}`, id: l.id, url: '', status: l.status, note: '', code: '', deviceCode: '' });
        await pollLogin(l.id, 'starting', 60);
        // Codex: nothing to send back; the runner sees the sign-in finish.
        if (lg.deviceCode) {
            await pollLogin(l.id, 'open', 900);
            await refresh();
        }
        st.error = '';
    } catch (e) {
        st.error = (e as Error).message;
    }
}

export async function sendCode(ev: Event) {
    ev.preventDefault();
    try {
        await rpc('login-code', { session: lg.id, text: lg.code });
        await pollLogin(lg.id, 'code', 90);
        await refresh();
        st.error = '';
    } catch (e) {
        st.error = (e as Error).message;
    }
}

export function expiresSoon(p: ProfileRow): boolean {
    const at = p.loginExpires ?? 0;
    return p.state !== 'logged out' && at > 0 && at - now.value < 7 * 86400000;
}

export const checking = signal({ on: false });

export async function checkUsage() {
    checking.on = true;
    try {
        if (!(await act('probe-usage', {}))) return;
        // The runners answer within a few seconds each; the next snapshots show it.
        for (let i = 0; i < 12; i++) {
            await new Promise((r) => setTimeout(r, 2500));
            await refresh();
        }
    } catch (e) {
        st.error = (e as Error).message;
    } finally {
        checking.on = false;
    }
}

// ---------- updates (src/hubupdate.velt) ----------

export const upd = signal({ busy: '' });

export async function checkReleases() {
    upd.busy = 'check';
    try {
        if (!(await act('update-check', {}))) return;
        for (let i = 0; i < 8; i++) {
            await new Promise((r) => setTimeout(r, 2000));
            const before = st.hub?.releasesAt ?? 0;
            await refresh();
            if ((st.hub?.releasesAt ?? 0) !== before) break;
        }
    } finally {
        upd.busy = '';
    }
}

export async function installRelease(tag: string) {
    const from = st.hub ? `${st.hub.build || `installed ${st.hub.version}`}` : 'the current version';
    const ok = confirm(
        `Update the hub to ${tag}?\n\n` +
            `It downloads the release, checks its SHA256SUMS, tries it on a copy of the state and backs the state up. ` +
            `Then the hub restarts into it (the dashboard reconnects in a few seconds).\n\n` +
            `If ${tag} crashes or isn't healthy within 4 minutes, crew goes back to ${from} by itself.`,
    );
    if (!ok) return;
    upd.busy = tag;
    try {
        if (await act('update-hub', { text: tag })) await refresh();
    } finally {
        upd.busy = '';
    }
}

export async function rollbackHub() {
    const prev = st.hub?.previous ?? '';
    if (!prev || !confirm(`Take the hub back to ${prev}? It restarts (a few seconds).`)) return;
    upd.busy = 'rollback';
    try {
        if (await act('update-rollback', {})) await refresh();
    } finally {
        upd.busy = '';
    }
}

export async function updateRunners(on: string, force = false) {
    const to = st.hub?.dist ?? '';
    const who = on === 'all' ? 'every live runner not on it yet' : on;
    const how = force ? 'now: sessions running there stop, and crew resumes them after' : 'once it runs no sessions';
    if (!confirm(`Update ${who} to ${to}, ${how}?\n\nEach goes back to its version by itself if ${to} fails there.`)) return;
    upd.busy = `runner:${on}`;
    try {
        if (await act('update-runner', { on, force })) await refresh();
    } finally {
        upd.busy = '';
    }
}

// ---------- lifecycle ----------

let tick: ReturnType<typeof setInterval> | undefined;
let tail: ReturnType<typeof setInterval> | undefined;

export function start() {
    stopped = false;
    readHash();
    window.addEventListener('hashchange', readHash);
    loop();
    tick = setInterval(() => (clock.now = Date.now()), 5000);
    tail = setInterval(() => {
        const s = st.sessions.find((x) => x.id === ui.session);
        if (s && (!ended(s) || tr.id !== s.id)) follow();
    }, 1500);
}

export function stop() {
    stopped = true;
    window.removeEventListener('hashchange', readHash);
    clearInterval(tick);
    clearInterval(tail);
}

/** The New session form's runner choice for a Claude Code cloud session. */
export const CLOUD = '__cloud__';

/** Starts a cloud session for an open task (its brief and model). */
export async function cloudForTask(task: number) {
    try {
        await rpc<CloudStart>('cloud-spawn', { task, profile: 'any' });
        st.error = '';
        await refresh();
    } catch (e) {
        st.error = (e as Error).message;
    }
}
