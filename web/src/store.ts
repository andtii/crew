// The dashboard's state: one snapshot of the hub, refreshed whenever the feed says something
// changed, plus what the operator is looking at and typing. Every view reads from here.

import { signal, computed } from 'sigx';
import { MODEL_CHOICES, EFFORT_CHOICES, modelLabel,
    rpc,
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
    type PrRow, type CoordinatorSetup, type Memory, type Question, type Todo, type CloudStart, type HubInfo , type Stats } from './api';

export type View = 'overview' | 'sessions' | 'tasks' | 'prs' | 'fleet';
export const VIEWS: View[] = ['overview', 'sessions', 'tasks', 'prs', 'fleet'];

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
    coordinatorSetup: null as CoordinatorSetup | null,
    cloudStarts: [] as CloudStart[],
    memories: [] as Memory[],
    questions: [] as Question[],
    contextLimit: 500000,
    coordinatorTodos: [] as Todo[],
    notify: false, // browser notifications for new alerts
    publicUrl: '',
    defaultModel: '', // the crew's default model ('' = each subscription's)
    defaultEffort: '', // the crew's default reasoning effort ('' = Claude Code's)
    hub: null as HubInfo | null,
    pageBuild: null as string | null, // the hub build this page was loaded from (a new one: reload for its dashboard)
});

// What the operator is looking at.
// The session page's tabs (Chat is where it opens).
export type SessTab = 'chat' | 'details' | 'workers' | 'handoffs';

// The effort menus: "default" first, the crew's when one is set, else Claude Code's own.
export function effortChoices(): [string, string][] {
    const d = st.defaultEffort;
    return [['', d ? `Crew default (${EFFORT_CHOICES.find(([v]) => v === d)?.[1] ?? d})` : 'Default effort'], ...EFFORT_CHOICES];
}

// The model menus: "default" says what it means here, the crew's default model when one is set.
export function modelChoices(): [string, string][] {
    const d = st.defaultModel;
    return MODEL_CHOICES.map(([v, l]) => [v, v === '' && d ? `Crew default (${modelLabel(d)})` : l]);
}
export type FleetTab = 'machines' | 'members' | 'subs' | 'stats' | 'updates';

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
    view: 'overview' as View,
    task: 0, // task id in the Tasks side panel (0: the new-task form)
    filter: '', // agent name the task board is narrowed to
    session: '', // session id in the Sessions detail pane
    sessFilter: 'active' as 'all' | 'active' | 'ended',
    sessTab: 'chat' as SessTab, // the session page's tab: the chat first
    fleetTab: 'machines' as FleetTab, // the Fleet page's tab
    showGone: false, // Fleet > Members: the agents not seen for half an hour too
    spawning: false, // the Sessions pane shows the start form
    prAll: false, // PRs: every open one, not only what is due
    prClosed: [] as string[], // PR groups folded away
    compose: false, // narrow screens: the new-task form instead of the board
});

export const tr = signal({ id: '', lines: [] as Line[], last: 0 });
export const sp = signal({ on: '', dir: '', mode: '', model: '', effort: '', profile: '', prompt: '', repo: '' });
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
export const form = signal({ title: '', body: '', to: 'coordinator', os: '', tags: '', model: '' });
export const msg = signal({ to: 'all', text: '' });
// Signing a profile in again from here: the runner gets a link without opening a browser,
// you open it (any device), sign in, and paste the code claude.ai shows.
export const lg = signal({ key: '', id: '', url: '', status: '', note: '', code: '' });

const clock = signal({ now: Date.now() });
export const now = computed(() => clock.now + st.skew);

// ---------- derived ----------

export const agents = computed(() => st.agents.filter((a) => a.name !== OPERATOR));
export const activeAlerts = computed(() => {
    const rank = (a: Alert) => (a.severity === 'critical' ? 2 : a.severity === 'warning' ? 1 : 0);
    return st.alerts.filter((a) => a.resolvedAt === 0).sort((a, b) => Number(a.acked) - Number(b.acked) || rank(b) - rank(a) || b.lastAt - a.lastAt);
});
export const unackedAlerts = computed(() => activeAlerts.value.filter((a) => !a.acked));
export const liveRunners = computed(() => st.runners.filter((r) => now.value - r.lastSeen < 90000));
export const activeSessions = computed(() => st.sessions.filter((s) => !ended(s)));
export const duePrs = computed(() => st.prs.filter((p) => p.due));
export const openTasks = computed(() => st.tasks.filter((t) => t.status === 'open'));
export const claimedTasks = computed(() => st.tasks.filter((t) => t.status === 'claimed'));
export const agentTasks = (name: string) => st.tasks.filter((t) => t.claimedBy === name && t.status === 'claimed');

// Task ids are not PR numbers; a "#n" in a task title could be either. Taken as GitHub refs
// only when a repo is configured.
export const ghUrl = (n: number) => (st.repo ? `https://github.com/${st.repo}/issues/${n}` : '');
export const prUrl = (n: number) => (st.repo ? `https://github.com/${st.repo}/pull/${n}` : '');

// Latest GitHub line per ref, so an agent's PR shows "PUSH", "MERGED", "QUEUE FAIL"...
export const ghByRef = computed(() => {
    const m = new Map<number, CrewEvent>();
    for (const e of st.events) {
        if (e.kind !== 'gh') continue;
        for (const x of (e.text.match(/#\d+/g) ?? [])) m.set(Number(x.slice(1)), e);
    }
    return m;
});

// ---------- navigation ----------

function readHash() {
    const [view, arg] = location.hash.replace(/^#\/?/, '').split('/');
    ui.view = VIEWS.includes(view as View) ? (view as View) : 'overview';
    if (ui.view === 'sessions' && arg) pickSession(decodeURIComponent(arg), true);
    if (ui.view === 'tasks') ui.task = Number(arg) || 0;
}

export function go(view: View, arg = '') {
    const h = `#/${view}${arg ? `/${encodeURIComponent(arg)}` : ''}`;
    if (location.hash === h) readHash();
    else location.hash = h;
    window.scrollTo(0, 0);
}

// ---------- talking to the hub ----------

export async function refresh() {
    const s = await rpc<Snapshot>('snapshot');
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
    st.contextLimit = s.contextLimit ?? 500000;
    st.coordinatorTodos = s.coordinatorTodos ?? [];
    st.publicUrl = s.publicUrl ?? '';
    st.defaultModel = s.defaultModel ?? '';
    st.defaultEffort = s.defaultEffort ?? '';
    st.hub = s.hub ?? null;
    if (st.pageBuild === null && s.hub) st.pageBuild = s.hub.build;
    return s.last;
}

let stopped = false;
async function loop() {
    let last = 0;
    while (!stopped) {
        try {
            if (!st.connected) last = await refresh();
            st.connected = true;
            st.error = '';
            const p = await rpc<{ events: CrewEvent[]; last: number }>('feed', { since: last, wait: 25 });
            if (p.events.length > 0) {
                notifyAlerts(p.events);
                last = await refresh();
            }
        } catch (e) {
            st.connected = false;
            st.error = (e as Error).message;
            await new Promise((r) => setTimeout(r, 3000));
        }
    }
}

// New alerts as browser notifications, when turned on (the page has to be open somewhere).
function notifyAlerts(evs: CrewEvent[]) {
    if (!st.notify || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    for (const e of evs) {
        if (e.kind !== 'alert' && e.kind !== 'alert.resolved') continue;
        try {
            new Notification('crew', { body: e.text, tag: `crew-${e.seq}` });
        } catch {
            // not allowed here
        }
    }
}

export async function toggleNotify() {
    if (st.notify) {
        st.notify = false;
    } else if (typeof Notification !== 'undefined') {
        const p = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
        st.notify = p === 'granted';
    }
    save('crew.notify', st.notify ? '1' : '');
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

export async function ackAlert(id: number) {
    await act('alert-ack', { id });
    await refresh();
}

export async function ackAll() {
    for (const a of unackedAlerts.value) await act('alert-ack', { id: a.id });
    await refresh();
}

// ---------- tasks ----------

export async function post(ev: Event) {
    ev.preventDefault();
    if (!form.title.trim()) return;
    const ok = await act('post', {
        title: form.title,
        body: form.body,
        to: form.to,
        os: form.to === 'coordinator' ? '' : form.os,
        tags: form.to === 'coordinator' ? [] : form.tags.split(',').map((t) => t.trim()).filter(Boolean),
        model: form.model,
    });
    if (ok) {
        form.$set({ title: '', body: '', to: form.to, os: form.os, tags: form.tags, model: form.model });
        ui.compose = false;
    }
}

export async function send(ev: Event) {
    ev.preventDefault();
    if (!msg.text.trim()) return;
    if (await act('send', { to: msg.to, text: msg.text })) msg.text = '';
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
    if (!id) return;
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
        st.error = (e as Error).message;
    }
}

export function backToSessions() {
    ui.session = '';
    ui.spawning = false;
    go('sessions');
}

export function pickSession(id: string, keep = false) {
    if (ui.session === id && keep) return;
    ui.session = id;
    ui.spawning = false;
    tr.$set({ id: '', lines: [], last: 0 });
    follow();
}

// ---------- the coordinator ----------

// The live coordinator: the newest session with the role that isn't on its way out.
export const coordinator = computed(() => {
    const live = st.sessions.filter((s) => s.role === 'coordinator' && !ended(s) && s.status !== 'stopping');
    return live.length > 0 ? live[live.length - 1] : null;
});

// The start form, filled from how the last one was started.
export const co = signal({ open: false, on: '', dir: '', profile: 'any', model: '', prompt: '', tags: 'maintainer,github', busy: false, keep: true });

export function openCoordinatorForm() {
    const s = st.coordinatorSetup;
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
            on: co.on, dir: co.dir, profile: co.profile, model: co.model, text: co.prompt, title: 'coordinator',
            role: 'coordinator', tags: co.tags.split(',').map((t) => t.trim()).filter((t) => t !== ''), force: true, keep: co.keep,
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

// ---------- decisions ----------

// For you: open and not with a coordinator. With a coordinator: shown, but not yours yet.
export const openQuestions = computed(() => st.questions.filter((q) => q.status === 'open' && !q.to).sort((a, b) => a.at - b.at));
export const withLead = computed(() => st.questions.filter((q) => q.status === 'open' && !!q.to));
export const other = signal({ id: 0, text: '', busy: 0 });

export async function answerQuestion(id: number, choice: number, text = '') {
    if (other.busy) return;
    other.busy = id;
    if (await act('answer', { id, choice, text })) {
        if (other.id === id) {
            other.id = 0;
            other.text = '';
        }
        await refresh();
    }
    other.busy = 0;
}

// ---------- memories ----------

export const MEMORY_NAMES = ['coordinator', 'crew'];
export const mem = signal({ editing: '', text: '', busy: false });

export function editMemory(name: string) {
    mem.editing = name;
    mem.text = st.memories.find((m) => m.name === name)?.text ?? '';
}

export async function saveMemory(ev?: Event) {
    ev?.preventDefault();
    if (!mem.editing || mem.busy) return;
    mem.busy = true;
    if (await act('memory-set', { title: mem.editing, text: mem.text })) {
        mem.editing = '';
        await refresh();
    }
    mem.busy = false;
}

export async function spawnSession(ev: Event) {
    ev.preventDefault();
    if (!sp.prompt.trim()) return;
    if (sp.on === CLOUD) {
        // A Claude Code cloud session: a runner with that profile starts it; it joins the crew.
        try {
            await rpc<CloudStart>('cloud-spawn', { text: sp.prompt, model: sp.model, profile: sp.profile || 'any', repo: sp.repo });
            sp.prompt = '';
            st.error = '';
            await refresh();
            backToSessions();
        } catch (e) {
            st.error = (e as Error).message;
        }
        return;
    }
    try {
        const s = await rpc<Session>('spawn', { on: sp.on, dir: sp.dir, mode: sp.mode, model: sp.model, effort: sp.effort, profile: sp.profile, text: sp.prompt });
        sp.prompt = '';
        st.error = '';
        await refresh();
        go('sessions', s.id);
    } catch (e) {
        st.error = (e as Error).message;
    }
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
        if (l.status !== from) return;
        await new Promise((r) => setTimeout(r, 1000));
    }
}

export async function signIn(p: ProfileRow) {
    try {
        const l = await rpc<LoginRecord>('profile-login', { on: p.runner, profile: p.name });
        lg.$set({ key: `${p.runner}/${p.name}`, id: l.id, url: '', status: l.status, note: '', code: '' });
        await pollLogin(l.id, 'starting', 60);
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
    const how = force ? 'now: sessions running there stop (crew say resumes them)' : 'once it runs no sessions';
    if (!confirm(`Update ${who} to ${to}, ${how}?\n\nEach goes back to its version by itself if ${to} fails there.`)) return;
    upd.busy = `runner:${on}`;
    try {
        if (await act('update-runner', { on, force })) await refresh();
    } finally {
        upd.busy = '';
    }
}

// ---------- PR groups ----------

export function togglePrGroup(status: string) {
    ui.prClosed = ui.prClosed.includes(status) ? ui.prClosed.filter((s) => s !== status) : [...ui.prClosed, status];
    save('crew.prClosed', JSON.stringify(ui.prClosed));
}

// ---------- lifecycle ----------

let tick: ReturnType<typeof setInterval> | undefined;
let tail: ReturnType<typeof setInterval> | undefined;

export function start() {
    stopped = false;
    st.notify = load('crew.notify') === '1' && typeof Notification !== 'undefined' && Notification.permission === 'granted';
    try {
        ui.prClosed = JSON.parse(load('crew.prClosed') || '["WAITING AUTHOR","DRAFT"]');
    } catch {
        ui.prClosed = ['WAITING AUTHOR', 'DRAFT'];
    }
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
