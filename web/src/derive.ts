// What the pages say about a project, from the hub's snapshot: who is there, what needs you, how
// much of each machine it uses.

import { computed } from 'sigx';
import { type SecretAsk, ended, OPERATOR, type Agent, type Alert, type CloudStart, type CrewEvent, type Memory, type PrRow, type Question, type Runner, type Session } from './api';
import { st, now, projectOf, openProjects, prsOf, coordinatorOf, unackedAlerts, repoOf, repoLabel, liveRunners } from './store';
import { about, ago, liveness, usagePct } from './util';

/** ok = green, warn = amber, bad = red, info = blue, off = grey. */
export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'off';

// ---------- a project's tile ----------

export type Tile = { name: string; letter: string; color: string };
export const NO_PROJECT: Tile = { name: 'No project', letter: '?', color: '#A1A9B3' };
export const SHARED: Tile = { name: 'Shared', letter: 'S', color: '#C9D1D9' };

export function tileOf(id: string | undefined): Tile {
    const p = projectOf(id);
    return p ? { name: p.name, letter: p.name.trim().slice(0, 1) || '?', color: p.color || '#A1A9B3' } : NO_PROJECT;
}

// ---------- names ----------

/** "s657" for windows-pc-01-s657; a cloud or terminal session keeps its crew name. */
export function short(name: string | null | undefined): string {
    if (!name) return '';
    if (name === OPERATOR) return 'you';
    const s = st.sessions.find((x) => x.agent === name);
    return s ? s.id : /-(s\d+)$/.exec(name)?.[1] ?? name;
}

/** Who a message is for, as a person reads it. */
export function audience(to: string | null | undefined, project = ''): string {
    if (!to) return project ? `everyone in ${projectOf(project)?.name ?? project}` : 'everyone';
    if (to === 'coordinator') return 'coordinator';
    if (to.startsWith('machine:')) return `everyone on ${to.slice(8)}`;
    if (to === 'tag:cloud') return 'everyone in the cloud';
    if (to.startsWith('tag:')) return `everyone tagged ${to.slice(4)}`;
    return short(to);
}

/** A memory's name on the pages: what every session reads ("crew" on the hub) is called sessions. */
export const memoryName = (m: { name: string }) => (st.projects.length > 0 && m.name === 'crew' ? 'sessions' : m.name);

const OS_SHORT: Record<string, string> = { darwin: 'Mac', win32: 'Windows', linux: 'Linux' };
export const isCloud = (a: Agent) => a.tags.includes('cloud');

// ---------- who is in a project ----------

export type Person = { key: string; name: string; kind: 'session' | 'cloud' | 'own'; where: string; machine: string; title: string; text: string; tone: Tone; at: number };

const agentOf = (name: string) => (name ? st.agents.find((a) => a.name === name) : undefined);

export const sessionTone = (s: Session): Tone => (ended(s) ? (s.status === 'exited' ? 'off' : 'bad') : ['working', 'starting', 'cloud'].includes(s.status) ? 'ok' : 'warn');

/** What a session is called. One without a name ("continues s720") goes by what it says it does. */
export function nameOf(s: Session): string {
    return (/^continues [\w-]+$/.test(s.title.trim()) && agentOf(s.agent)?.status) || about(s.title);
}

/** What a session says it is doing: its crew status, else its title. */
export function doing(s: Session): string {
    return agentOf(s.agent)?.status || (s.role === 'coordinator' ? '' : nameOf(s));
}

/** Cloud sessions that are there or on their way (started by crew, or joined on their own). */
export function cloudsOf(project: string): { start: CloudStart | null; agent: Agent | undefined; id: string }[] {
    const starts = st.cloudStarts.filter((c) => (c.project ?? '') === project && !['left', 'failed'].includes(c.status));
    const known = new Set(st.cloudStarts.map((c) => c.agent).filter(Boolean));
    const alone = st.agents.filter((a) => isCloud(a) && (a.project ?? '') === project && !known.has(a.name) && liveness(a, now.value) !== 'gone');
    return [...starts.map((c) => ({ start: c, agent: agentOf(c.agent), id: c.id })), ...alone.map((a) => ({ start: null, agent: a, id: a.name }))];
}

/** Cloud sessions that joined on their own: crew didn't start them, so no start of theirs is known. */
export const joinedOf = (project: string): Agent[] => cloudsOf(project).flatMap((c) => (!c.start && c.agent ? [c.agent] : []));

/** Sessions in a terminal of someone's own: on the crew, not started by it. */
export function ownOf(project: string): Agent[] {
    const crew = new Set([...st.sessions.map((s) => s.agent), ...st.cloudStarts.map((c) => c.agent)]);
    return st.agents.filter((a) => a.name !== OPERATOR && !!a.host && !isCloud(a) && !crew.has(a.name) && (a.project ?? '') === project && liveness(a, now.value) !== 'gone');
}

export function peopleOf(project: string): Person[] {
    // Its `crew watch` stopped: the crew no longer reaches it until it starts the watch again.
    const lapsed = (name: string) => { const a = st.agents.find((x) => x.name === name); return a ? liveness(a, now.value) === 'lapsed' : false; };
    const out: Person[] = st.sessions.filter((s) => (s.project ?? '') === project && !ended(s)).map((s) => ({
        key: s.id, name: s.id, kind: 'session', where: `${OS_SHORT[s.os] ?? s.os}${s.agent && lapsed(s.agent) ? ', watch stopped' : ''}`, machine: s.runner, title: s.role === 'coordinator' ? 'Coordinator' : nameOf(s), text: doing(s), tone: sessionTone(s), at: s.updated,
    }));
    for (const c of cloudsOf(project)) {
        const live = c.agent ? liveness(c.agent, now.value) === 'live' : true;
        out.push({
            key: c.id, name: c.agent?.name ?? c.id, kind: 'cloud', where: 'Cloud', machine: '', title: about(c.start?.title ?? '') || c.agent?.name || c.id,
            text: c.agent?.status || (c.start ? (c.start.status === 'joined' ? about(c.start.title) : `${c.start.status}: ${about(c.start.title)}`) : 'idle'), tone: live ? 'ok' : 'warn', at: c.agent?.lastSeen ?? c.start?.updated ?? 0,
        });
    }
    for (const a of ownOf(project)) {
        out.push({ key: a.name, name: a.name, kind: 'own', where: `${OS_SHORT[a.os] ?? a.os}, your own terminal${lapsed(a.name) ? ', watch stopped' : ''}`, machine: a.host, title: a.name, text: a.status || 'idle', tone: liveness(a, now.value) === 'live' ? 'ok' : 'warn', at: a.lastSeen });
    }
    // Who works first, the cloud after your machines, then the last heard from.
    const rank = (p: Person) => (p.tone === 'ok' ? 0 : 2) + (p.kind === 'cloud' ? 1 : 0);
    return out.sort((a, b) => rank(a) - rank(b) || b.at - a.at);
}

/** "10 working", "2 idle", "quiet": a project in the sidebar. */
export function pulse(project: string): string {
    const ps = peopleOf(project);
    const working = ps.filter((p) => p.tone === 'ok').length;
    return working > 0 ? `${working} working` : ps.length > 0 ? `${ps.length} idle` : 'quiet';
}

/** Everyone a message to the whole project reaches. */
export const reachOf = (project: string) => st.agents.filter((a) => a.name !== OPERATOR && (a.project ?? '') === project && liveness(a, now.value) !== 'gone');

// ---------- pull requests ----------

export function syncFor(project: string): { at: number; note: string; on: boolean } {
    if (!project) return { at: st.prsSyncedAt, note: st.prsSyncNote, on: st.repo !== '' };
    const xs = st.prSyncs.filter((y) => y.project === project);
    if (xs.length === 0) return { at: 0, note: '', on: false };
    // The same trouble everywhere (gh logged out) is said once.
    const bad = xs.filter((x) => x.note);
    const same = bad.length > 1 && bad.every((x) => x.note === bad[0].note);
    // One that can't be read says since when; it doesn't make the others look old.
    const read = (x: { note: string }) => !x.note || x.note.startsWith('partial');
    const good = xs.filter(read);
    const old = (x: { note: string; at: number }) => (good.length > 0 && !read(x) && !x.note.startsWith('not on GitHub') && x.at > 0 ? `, last read ${ago(x.at, now.value)} ago` : '');
    const note = same ? bad[0].note : bad.map((x) => { const l = repoLabel(x.repo, project); return `${l ? `${l}: ` : ''}${x.note}${old(x)}`; }).join('; ');
    // All of the others were read since: the one that waited longest.
    return { at: Math.min(...(good.length > 0 ? good : xs).map((x) => x.at)), note, on: true };
}

export function prNote(project: string): { due: number; open: number; note: string } {
    const open = prsOf(project);
    const due = open.filter((p) => p.due).length;
    const why = !repoOf(project) ? 'no repository' : !syncFor(project).on ? 'not followed' : '';
    return { due, open: open.length, note: why || (due > 0 ? `due, of ${open.length} open` : `${open.length} open`) };
}

/** Where a pull request stands, as one chip. */
export function prState(p: PrRow): { text: string; tone: Tone } {
    if (p.waiting) return { text: 'unanswered comment', tone: 'warn' };
    switch (p.status) {
        case 'RE-REVIEW DUE':
            return p.mark ? { text: 'in review', tone: 'info' } : { text: 'pushed since its review', tone: 'warn' };
        case 'REVIEW DUE':
            return p.mark ? { text: 'in review', tone: 'info' } : { text: 'needs a reviewer', tone: 'warn' };
        case 'APPROVED, STALE':
            return { text: 'approved, pushed since', tone: 'warn' };
        case 'APPROVED, NOT LANDED':
            return { text: 'approved', tone: 'ok' };
        case 'WAITING AUTHOR':
            return { text: 'waits for its author', tone: 'off' };
        case 'DRAFT':
            return { text: 'draft', tone: 'off' };
        default:
            return { text: p.status.toLowerCase(), tone: 'off' };
    }
}

// ---------- machines ----------

export const isUp = (r: Runner) => now.value - r.lastSeen < 90000;

export const runningOn = (project: string, runner: string) => st.sessions.filter((s) => s.runner === runner && (s.project ?? '') === project && !ended(s)).length;

export const shareOn = (project: string, runner: string) => projectOf(project)?.shares.find((s) => s.runner === runner)?.max ?? 0;

/** Sessions that fit on a machine in all: those there and the room left (-1 = it hasn't said). */
export function fits(r: Runner): number {
    const m = r.machine;
    if (!m) return -1;
    const here = st.sessions.filter((s) => s.runner === r.name && !ended(s)).length;
    return m.maxSessions > 0 ? m.maxSessions : m.room >= 0 ? here + m.room : -1;
}

/** The machine a folder is on: by the runners' roots, else by how the path is written. "" = no telling. */
export function machineOf(dir: string): string {
    const win = /^[A-Za-z]:[\\/]/.test(dir);
    const key = (x: string) => (win ? x.toLowerCase() : x).split('\\').join('/').replace(/\/+$/, '');
    const d = key(dir);
    const all = [...st.runners].sort((a, b) => b.lastSeen - a.lastSeen);
    const under = all.find((r) => r.roots.some((x) => x && (d === key(x) || d.startsWith(`${key(x)}/`))));
    if (under) return under.name;
    const os = win ? 'win32' : d.startsWith('/Users/') || d.startsWith('/private/') ? 'darwin' : d.startsWith('/home/') ? 'linux' : '';
    const of = all.filter((r) => r.os === os);
    return of.length > 0 ? of[0].name : '';
}

/** The subscriptions by name, over every machine: its week's use, and the sessions of each project on it,
 *  `cloud` of them in the cloud. A cloud session that joined on its own doesn't say whose it is: not counted. */
export function accounts(): { name: string; used: number; resetsAt: number; running: Map<string, number>; cloud: Map<string, number>; limitedUntil: number; states: string[] }[] {
    const out = new Map<string, { name: string; used: number; resetsAt: number; running: Map<string, number>; cloud: Map<string, number>; limitedUntil: number; states: string[] }>();
    for (const p of st.profiles) {
        const x = out.get(p.name) ?? { name: p.name, used: -1, resetsAt: 0, running: new Map<string, number>(), cloud: new Map<string, number>(), limitedUntil: 0, states: [] };
        const week = p.usage.find((w) => w.window === 'seven_day');
        if (week && usagePct(week, now.value) / 100 >= x.used) {
            x.used = usagePct(week, now.value) / 100;
            x.resetsAt = week.resetsAt;
        }
        x.limitedUntil = Math.max(x.limitedUntil, p.limitedUntil > now.value ? p.limitedUntil : 0);
        x.states.push(p.state);
        out.set(p.name, x);
    }
    for (const s of st.sessions) {
        if (ended(s)) continue;
        const x = out.get(s.profile || 'default');
        if (x) x.running.set(s.project ?? '', (x.running.get(s.project ?? '') ?? 0) + 1);
    }
    for (const c of st.cloudStarts) {
        if (!c.agent || ['left', 'failed', 'queued'].includes(c.status)) continue; // as the hub counts them (cloudLoad)
        const x = out.get(c.profile || 'default');
        const of = c.project ?? '';
        if (!x) continue;
        x.running.set(of, (x.running.get(of) ?? 0) + 1);
        x.cloud.set(of, (x.cloud.get(of) ?? 0) + 1);
    }
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** No machine takes another session right now. */
export const fleetFull = computed(() => liveRunners.value.length > 0 && liveRunners.value.every((r) => r.machine?.room === 0));

// ---------- memories ----------

export type MemoryGroup = { title: string; note: string; items: Memory[] };

/** A project's memories by who reads them ("" = a hub without projects). Not written yet: updated 0. */
export function memoriesOf(project: string): MemoryGroup[] {
    const own = st.memories.filter((m) => (m.project ?? '') === project);
    const shared = project ? st.memories.filter((m) => !m.project) : [];
    const empty = (name: string): Memory => ({ name, text: '', updated: 0, by: '', project });
    const every = [...shared.filter((m) => m.name === 'owner'), own.find((m) => m.name === 'crew') ?? empty('crew')];
    if (!project) every.unshift(...own.filter((m) => m.name === 'owner'));
    const known = ['crew', 'coordinator', ...(project ? [] : ['owner'])];
    return [
        { title: 'Every session reads', note: 'Given at the start, and again after a handover', items: every },
        { title: 'The coordinator also reads', note: 'Across handovers', items: [own.find((m) => m.name === 'coordinator') ?? empty('coordinator')] },
        { title: 'Opened when needed', note: 'A session asks for it by name', items: [...own.filter((m) => !known.includes(m.name)).sort((a, b) => b.updated - a.updated), ...shared.filter((m) => m.name !== 'owner')] },
    ].filter((g) => g.items.length > 0);
}

/** What a new session of a project is given at its start. */
export const startMemories = (project: string) => memoriesOf(project)[0].items.filter((m) => m.text.trim() !== '');

export const chars = (n: number) => n.toLocaleString('en-US');

// ---------- what needs you ----------

export type Need =
    | { key: string; kind: 'question'; tile: Tile; project: string; tone: Tone; label: string; at: number; q: Question }
    | { key: string; kind: 'agent'; tile: Tile; project: string; tone: Tone; label: string; at: number; a: Agent; dir: string }
    | { key: string; kind: 'secret'; tile: Tile; project: string; tone: Tone; label: string; at: number; s: SecretAsk }
    | { key: string; kind: 'alert'; tile: Tile; project: string | null; tone: Tone; label: string; at: number; alert: Alert };

const SEV: Record<string, { label: string; tone: Tone }> = { critical: { label: 'Critical', tone: 'bad' }, warning: { label: 'Warning', tone: 'warn' }, info: { label: 'Info', tone: 'info' } };

/** The project an alert is about; null = every one's (a machine, a subscription). */
export function alertProject(a: Alert): string | null {
    const [kind, ...rest] = a.key.split(':');
    if (kind === 'coordinator') return rest[1] ?? '';
    if (['stuck', 'ended', 'waiting'].includes(kind)) return st.sessions.find((s) => s.id === rest[0])?.project ?? null;
    if (kind === 'orphans') return st.sessions.find((s) => s.agent === rest.join(':'))?.project ?? null;
    if (kind === 'note') return rest[1] ?? '';
    if (kind === 'question') return st.questions.find((q) => `q${q.id}` === rest[0])?.project ?? null;
    return null;
}

/** Sessions the hub couldn't place: no messages and no memories reach them. Only those still there: one
 *  that is gone needs no project, and asks again when it is back. One with no machine never joined: a
 *  session that left, whose last request came after. */
export const loose = computed<Agent[]>(() => {
    if (st.projects.length === 0) return [];
    return st.agents.filter((a) => a.name !== OPERATOR && !a.project && !!a.host && now.value - a.lastSeen < 1800000 && !st.sessions.some((s) => s.agent === a.name && ended(s)));
});

export const needs = computed<Need[]>(() => {
    const some = st.projects.length > 0;
    const of = (id: string | null | undefined): Tile => (!some ? SHARED : id === null ? SHARED : tileOf(id ?? ''));
    const out: Need[] = [];
    for (const q of st.questions.filter((x) => x.status === 'open' && !x.to).sort((a, b) => a.at - b.at)) {
        out.push({ key: `q${q.id}`, kind: 'question', tile: of(q.project), project: q.project ?? '', tone: 'info', label: 'Your call', at: q.at, q });
    }
    for (const s of st.secretAsks.filter((x) => x.status === 'open').sort((a, b) => a.at - b.at)) {
        out.push({ key: `s${s.id}`, kind: 'secret', tile: of(s.project), project: s.project, tone: 'info', label: s.kind === 'use' ? 'Allow it?' : 'Type it in', at: s.at, s });
    }
    for (const a of loose.value) {
        out.push({ key: `a${a.name}`, kind: 'agent', tile: NO_PROJECT, project: '', tone: 'warn', label: 'Place it', at: a.lastSeen, a, dir: st.sessions.find((s) => s.agent === a.name)?.dir ?? a.dir });
    }
    const asked = new Set(out.map((n) => n.key));
    for (const x of unackedAlerts.value) {
        // A question that waits long raises an alert of its own: it is in the list already.
        if (x.key.startsWith('question:') && asked.has(x.key.slice(9))) continue;
        if (x.key.startsWith('secret:') && asked.has(x.key.slice(7))) continue;
        const s = SEV[x.severity] ?? SEV.info;
        const p = alertProject(x);
        out.push({ key: `x${x.id}`, kind: 'alert', tile: of(p), project: p, tone: s.tone, label: s.label, at: x.firstAt, alert: x });
    }
    return out;
});

export const needsOf = (project: string) => needs.value.filter((n) => n.project === project && n.kind !== 'agent');

// ---------- activity ----------

/** One line per event worth telling, across the projects; `all`: every one, joins and runners too. */
export function activity(max: number, all = false): CrewEvent[] {
    const quiet = all ? [] : ['join', 'leave', 'session.started', 'runner', 'alert.resolved', 'pr.due', 'cloud'];
    const out: CrewEvent[] = [];
    for (let i = st.events.length - 1; i >= 0 && out.length < max; i--) {
        const e = st.events[i];
        if (quiet.includes(e.kind) || (!all && e.kind === 'msg' && e.from === 'crew')) continue;
        // A message to you comes as an alert too: once is enough.
        if (!all && e.kind === 'alert' && / writes: /.test(e.text.split('\n')[0]) && e.text.startsWith('[info] ')) continue;
        out.push(e);
    }
    return out;
}

/** Whether a project has a coordinator, and how it is doing. */
export function leadOf(project: string): { s: Session | null; tone: Tone; status: string; where: string; text: string } {
    const s = coordinatorOf(project);
    if (s) return { s, tone: sessionTone(s), status: s.status, where: `${s.id} on ${s.runner}`, text: doing(s) };
    const own = openProjects.value.find((p) => p.row.id === project)?.row.coordinator;
    if (own) return { s: null, tone: 'ok', status: 'there', where: own, text: agentOf(own)?.status ?? '' };
    return { s: null, tone: 'off', status: 'none', where: '', text: '' };
}
