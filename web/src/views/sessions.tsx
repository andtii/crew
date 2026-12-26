// Sessions crew started: workers under the coordinator that started them, one open at a time.

import { MODES, ended, modelLabel, sessionModel, cloudUrl, cloudAsSession, sessionEngine, profileEngine, ENGINE_LABEL, type Engine, type Agent, type Session, type Line, type HandoffRecord } from '../api';
import { reposOf, st, ui, tr, sp, talk, now, liveRunners, act, refresh, spawnSession, backToSessions, sayToSession, CLOUD, go, onPaste, onDrop, dropImage, toBottom, type SessTab, modelChoices, effortChoices, openProjects, projectOf, moveWho, coordinatorOf, said, loadMessages } from '../store';
import { about, ago, osLabel, money, liveness } from '../util';
import { Icon, Header, ProjectField, Tile, Chip, Seg, To } from '../ui';
import { tileOf, ownOf, nameOf, joinedOf, isCloud, sessionTone, startMemories, memoryName, chars, short, NO_PROJECT, type Tile as TileInfo } from '../derive';
import { Markdown } from '../markdown';
import { MessageRow } from './messages';
import { PreviewRow, PreviewForm, previewOver, portsIn } from '../previews';

const STATUS_TEXT: Record<string, string> = {
    queued: 'Queued',
    starting: 'Starting',
    working: 'Working',
    idle: 'Idle, waiting for input',
    stopping: 'Stopping',
    exited: 'Exited',
    failed: 'Failed',
    lost: 'Lost',
    cloud: 'In the cloud',
};

// Who started whom: a session's `by` is the crew name (`agent`) of the session that spawned it.
// A handover makes one line of work out of a chain of sessions: a session that handed over sits
// inside its successor, and what it started goes to the newest session of its chain, so a
// coordinator and its predecessors read as one tree instead of one per generation. A coordinator
// sits under nobody: one that took over from a worker was started by it, but leads it now.
function tree(list: Session[], handoffs: HandoffRecord[]) {
    const byId = new Map(list.map((s) => [s.id, s]));
    const byAgent = new Map(list.filter((s) => s.agent).map((s) => [s.agent, s]));
    const next = new Map<string, string>();
    for (const h of handoffs) if (h.fromSession && h.toSession && byId.has(h.toSession)) next.set(h.fromSession, h.toSession);
    const newest = (s: Session): Session => {
        let cur = s;
        for (let i = 0; i < 50 && next.has(cur.id); i++) cur = byId.get(next.get(cur.id)!) ?? cur;
        return cur;
    };
    const kids = new Map<string, Session[]>();
    const roots: Session[] = [];
    for (const s of list) {
        const starter = byAgent.get(s.by);
        const after = next.get(s.id);
        const leads = s.role === 'coordinator' && !ended(s);
        const parent = after !== undefined ? byId.get(after) : starter && !leads ? newest(starter) : undefined;
        if (parent && parent.id !== s.id) {
            const k = kids.get(parent.id) ?? [];
            k.push(s);
            kids.set(parent.id, k);
        } else {
            roots.push(s);
        }
    }
    return { roots, kids };
}

const recent = (a: Session, b: Session) => Number(ended(a)) - Number(ended(b)) || Number(b.role === 'coordinator') - Number(a.role === 'coordinator') || b.updated - a.updated;

/** A session crew didn't start (in someone's own terminal, or a cloud one that joined), as a row of the list: crew reads and writes messages, no more. */
function ownAsSession(a: Agent): Session {
    return {
        id: a.name, runner: a.host, os: isCloud(a) ? 'cloud' : a.os, dir: a.dir, by: '', title: a.status || (isCloud(a) ? 'In the cloud' : 'In your own terminal'), mode: '', model: '', profile: a.profile, agent: a.name,
        status: liveness(a, now.value) === 'live' ? 'working' : 'idle', claudeId: '', cost: 0, turns: 0, exit: '', created: a.lastSeen, updated: a.lastSeen, lines: [], nextLine: 1, role: 'own', project: a.project,
    } as Session;
}

type Group = { id: string; tile: TileInfo; lead: string; rows: { s: Session; depth: number }[]; over: Session[]; working: number; idle: number };

/** A project's list: its coordinator (one, always the first row), the workers under it and who
 *  started them, and the ended ones apart. */
function groupOf(id: string, everything: boolean): Group {
    const mine = (x: { project?: string }) => everything || (x.project ?? '') === id;
    const all = [...st.sessions.filter(mine), ...st.cloudStarts.filter(mine).map(cloudAsSession)];
    const own = (everything ? st.projects.length === 0 ? [...ownOf(''), ...joinedOf('')] : [] : [...ownOf(id), ...joinedOf(id)]).map(ownAsSession);
    const { roots, kids } = tree(all, st.handoffs);
    const rows: { s: Session; depth: number }[] = [];
    const live = (s: Session): boolean => !ended(s) || (kids.get(s.id) ?? []).some(live);
    // An ended one stays in the tree only where someone it started still runs.
    const walk = (s: Session, depth: number) => {
        if (!live(s)) return;
        const show = !ended(s);
        if (show) rows.push({ s, depth });
        for (const k of [...(kids.get(s.id) ?? [])].sort(recent)) walk(k, show ? depth + 1 : depth);
    };
    const lead = coordinatorOf(everything ? ui.project : id)?.id ?? '';
    for (const s of [...roots].sort((a, b) => Number(b.id === lead) - Number(a.id === lead) || recent(a, b))) {
        const from = rows.length;
        walk(s, 0);
        // Workers sit under the coordinator also when someone else started them, with their own under them.
        if (lead && s.id !== lead) for (const r of rows.slice(from)) r.depth++;
    }
    rows.push(...own.map((s) => ({ s, depth: 0 })));
    const working = rows.filter((r) => ['working', 'starting', 'cloud'].includes(r.s.status)).length;
    return { id, tile: tileOf(id), lead, rows, over: all.filter(ended).sort((a, b) => b.updated - a.updated), working, idle: rows.length - working };
}

/** Of a session: where it runs, on what, how much it holds or has cost. */
function metaOf(s: Session): string {
    if (s.role === 'own') return `${s.os === 'cloud' ? 'in the cloud, joined on its own' : `${osLabel(s.os)}, your own terminal`}, ${ago(s.updated, now.value)} ago`;
    const state = s.status === 'cloud' ? 'joined' : s.status;
    if (s.role === 'cloud') return [state, 'in the cloud', s.agent, ended(s) ? `${ago(s.updated, now.value)} ago` : ''].filter(Boolean).join(', ');
    const after = ended(s) ? st.handoffs.find((h) => h.fromSession === s.id && h.toSession)?.toSession : undefined;
    const size = (s.context ?? 0) >= 100000 ? `${tok(s.context ?? 0)} in context` : s.cost > 0 ? money(s.cost) : `${s.steps ?? 0} steps`;
    return [after ? `handed over to ${after}` : state, s.runner, s.profile || 'default', sessionEngine(s) === 'codex' ? 'Codex' : '', sessionModel(s) === 'default' ? '' : sessionModel(s), size, s.status === 'working' ? '' : `${ago(s.updated, now.value)} ago`].filter(Boolean).join(', ');
}

export function Sessions() {
    const some = st.projects.length > 0;
    const scope = some && !ui.project ? 'all' : ui.sessScope;
    const one = groupOf(ui.project, !some);
    const groups = scope === 'all' && some
        ? [...openProjects.value.map((p) => groupOf(p.row.id, false)), groupOf('', false)].filter((g) => g.id !== '' || g.rows.length + g.over.length > 0)
        : [one];
    const cur = findSession(ui.session);
    const p = projectOf(ui.project);
    const total = some ? openProjects.value.reduce((n, x) => n + groupOf(x.row.id, false).rows.length, groupOf('', false).rows.length) : one.rows.length;
    const today = groups.flatMap((g) => [...g.rows.map((r) => r.s), ...g.over]).filter((s) => now.value - s.created < 86400000).reduce((n, s) => n + s.cost, 0);
    const over = groups.flatMap((g) => g.over);
    const overCloud = over.filter((s) => s.role === 'cloud' && s.claudeId).length;

    const Row = (s: Session, depth: number, lead = false) => {
        const on = ui.session === s.id && !ui.spawning;
        const hot = !ended(s) && st.contextLimit > 0 && (s.context ?? 0) >= st.contextLimit * 0.8;
        return (
            <button
                key={s.id}
                class={`sess ${on ? 'sel' : ''} ${ended(s) ? 'ended' : ''}`}
                style={`padding-left:${16 + Math.min(depth, 3) * 18}px`}
                aria-pressed={on ? 'true' : 'false'}
                onClick={() => go('sessions', s.id)}
            >
                <span class={`dot tone-${sessionTone(s)}`} />
                <span class="sid mono" title={s.agent}>{s.role === 'own' ? '' : s.id}</span>
                <span class="grow">
                    <span class={`sess-title ${lead ? 'is-lead' : ''}`} title={s.title}>{lead ? 'Coordinator' : s.role === 'own' ? <span class="mono sm">{s.id}</span> : nameOf(s) || '(untitled)'}</span>
                    <span class={`sess-meta ${s.wantModel || hot ? 'warn' : ''}`} title={s.wantModel ? `Asked ${modelLabel(s.wantModel)}; its week is used up` : hot ? 'Its context is close to the limit where crew asks it to hand over' : undefined}>
                        {metaOf(s)}
                    </span>
                </span>
            </button>
        );
    };

    const Over = (g: Group) => {
        if (g.over.length === 0 || scope === 'working') return null;
        // Under Ended: all of them, newest first, with nothing to fold.
        if (scope === 'ended') return <>{g.over.slice(0, 200).map((s) => Row(s, 0))}</>;
        const open = ui.endedOpen.includes(g.id) || g.over.some((s) => s.id === ui.session);
        const names = g.over.slice(0, 3).map((s) => nameOf(s) || s.id).join(', ');
        const cost = g.over.reduce((n, s) => n + s.cost, 0);
        return (
            <>
                <button class="sess-over" aria-expanded={open ? 'true' : 'false'} onClick={() => (ui.endedOpen = open ? ui.endedOpen.filter((x) => x !== g.id) : [...ui.endedOpen, g.id])}>
                    {open ? 'Fold' : '+'} {g.over.length} ended{open ? '' : `: ${names}${g.over.length > 3 ? '…' : ''}`}{cost > 0 ? ` (${money(cost)})` : ''}
                </button>
                {open && g.over.slice(0, 60).map((s) => Row(s, 1))}
            </>
        );
    };

    const head = scope === 'all' && some ? 'Sessions in every project' : p ? `${p.name} sessions` : 'Sessions';
    const lead = coordinatorOf(ui.project);
    const sub = scope === 'all' && some ? 'Grouped by project. Pick one to read and steer it.' : one.rows.length === 0 ? 'Nobody works here right now.' : lead ? `Workers sit under the coordinator${p ? ' of this project' : ''}.` : `${one.rows.length === 1 ? 'One session' : `${one.rows.length} sessions`}, no coordinator.`;
    return (
        <div class={`sess-page ${ui.spawning || cur ? 'has-sel' : ''}`}>
            {Header(
                head,
                sub,
                <>
                    {Seg(
                        'Which sessions',
                        some && !p ? [['all', `All projects ${total}`]] : [['one', `${p?.name ?? 'All'} ${one.rows.length}`], ['working', `Working ${one.working}`], ...(one.over.length > 0 || scope === 'ended' ? ([['ended', `Ended ${one.over.length}`]] as ['ended', string][]) : []), ...(some ? ([['all', `All projects ${total}`]] as ['all', string][]) : [])],
                        scope,
                        (v) => (ui.sessScope = v),
                    )}
                    <button class="btn primary" onClick={() => (ui.spawning = true)} title="Start a session on one of the machines, or in the cloud">
                        {Icon('plus', 16)} New session{p ? ` in ${p.name}` : ''}
                    </button>
                </>,
                p ? { of: tileOf(p.id) } : undefined,
            )}
            <div class={`split sess-split ${ui.spawning || cur ? 'has-sel' : ''}`}>
                <section class="card list-pane" aria-label="Session list">
                    <div class="list-scroll">
                        {groups.map((g) => (
                            <div key={g.id || 'none'}>
                                {groups.length > 1 && (
                                    <div class="sess-head" style={`border-top-color:${g.tile.color}`}>
                                        {Tile(g.tile)}
                                        <span class="strong grow">{g.tile.name}</span>
                                        <span class="xs dim">{g.rows.length === 0 ? 'nobody' : `${g.working} working, ${g.idle} idle`}</span>
                                    </div>
                                )}
                                {g.rows.filter((r) => scope !== 'ended' && (scope !== 'working' || ['working', 'starting', 'cloud'].includes(r.s.status))).map((r) => Row(r.s, r.depth, r.s.id === g.lead))}
                                {scope === 'ended' && g.over.length === 0 && <div class="empty-row">No ended sessions{p ? ` in ${p.name}` : ''}.</div>}
                                {scope !== 'ended' && g.rows.length === 0 && groups.length === 1 && (
                                    <div class="empty-row">{st.runners.length === 0 ? 'No machines yet. On one: crew runner --root ~/code' : `No sessions${p ? ` in ${p.name}` : ''} yet.`}</div>
                                )}
                                {Over(g)}
                            </div>
                        ))}
                    </div>
                    <div class="list-foot dim xs">
                        <span>
                            {liveRunners.value.length} machine{liveRunners.value.length === 1 ? '' : 's'}, {money(today)} today
                        </span>
                        {over.length > 0 && (
                            <button
                                class="btn sm ghost"
                                title="Take every ended session (failed, exited, lost) off the hub"
                                onClick={() => {
                                    const ids = over.map((x) => x.id);
                                    if (confirm(`Remove ${ids.length} ended session${ids.length === 1 ? '' : 's'}${p && scope !== 'all' ? ` of ${p.name}` : ''}? Their transcripts go; handover notes stay.${overCloud > 0 ? ` ${overCloud} of them ran in the cloud: they stay on claude.ai until you archive them there, and crew's link to their pages goes.` : ''}`)) act('session-remove', { ids }).then(refresh);
                                }}
                            >
                                Clear {over.length} ended
                            </button>
                        )}
                    </div>
                </section>

                <section class="card detail-pane" aria-label="Session">
                    {ui.spawning || !cur ? SpawnOrEmpty(!ui.spawning) : cur.role === 'own' ? Own(cur) : Detail(cur, workersOf(cur))}
                </section>
            </div>
        </div>
    );
}

function findSession(id: string): Session | null {
    if (!id) return null;
    const s = st.sessions.find((x) => x.id === id);
    if (s) return s;
    const c = st.cloudStarts.find((x) => x.id === id);
    if (c) return cloudAsSession(c);
    const a = st.agents.find((x) => x.name === id);
    if (!a) return null;
    // A session's own crew name opens the session.
    const by = st.sessions.find((x) => x.agent === id) ?? null;
    return by ?? ownAsSession(a);
}

function workersOf(s: Session): Session[] {
    return tree([...st.sessions, ...st.cloudStarts.map(cloudAsSession)], st.handoffs).kids.get(s.id) ?? [];
}

/** Whose session it is, what it was told, and the way into another project. */
function ProjectStrip(cur: Session) {
    if (st.projects.length === 0) return null;
    const p = projectOf(cur.project);
    const names = p ? startMemories(p.id) : [];
    const size = names.reduce((n, m) => n + m.text.length, 0);
    const own = names.filter((m) => m.project).map(memoryName);
    const read = [names.some((m) => !m.project) ? 'owner' : '', own.length > 0 ? `${p?.name}’s memories` : ''].filter(Boolean).join(' and ');
    const others = openProjects.value.filter((x) => x.row.id !== cur.project);
    return (
        <div class="strip">
            {Tile(p ? tileOf(p.id) : NO_PROJECT)}
            <span class="sm strip-text">
                {p ? (
                    <>
                        <b>{p.name}</b> <span class="muted">session. {read ? `${cur.role === 'cloud' ? 'It was given' : cur.role === 'own' ? 'It can read' : 'It read'} ${read} (${chars(size)} characters) and hears` : 'It hears'} only {p.name}.</span>
                    </>
                ) : (
                    <>
                        <b>No project.</b> <span class="muted">No messages and no memories reach it until you place it.</span>
                    </>
                )}
            </span>
            {others.length > 0 &&
                (ui.moving ? (
                    <span class="row-gap">
                        <select class="btn-select" aria-label="Move it to" value="" onChange={(e: Event) => moveWho(cur.agent || cur.id, (e.target as HTMLSelectElement).value)}>
                            <option value="">Move it, and what it started, to…</option>
                            {others.map((x) => <option key={x.row.id} value={x.row.id}>{x.row.name}</option>)}
                        </select>
                        <button class="btn sm ghost" onClick={() => (ui.moving = false)}>Cancel</button>
                    </span>
                ) : (
                    <button class="btn sm" onClick={() => (ui.moving = true)}>{p ? 'Move to another project' : 'Put it in a project'}</button>
                ))}
        </div>
    );
}

/** A session crew didn't start: what it says it does, the messages to and from it, and a new one to it. */
function Own(cur: Session) {
    const a = st.agents.find((x) => x.name === cur.id);
    const cloud = cur.os === 'cloud';
    const read = said.loaded && said.project === ui.project;
    const msgs = read ? said.list.filter((e) => e.from === cur.id || e.to === cur.id).reverse() : [];
    return (
        <div class="detail">
            <div class="detail-top own">
                <div class="top-row">
                    <button class="btn sm ghost back" onClick={backToSessions} aria-label="All sessions">←</button>
                    <h2 class="detail-title mono">{cur.id}</h2>
                    {Chip(sessionTone(cur), cur.status === 'working' ? 'there' : 'quiet')}
                </div>
                {Facts([['Machine', cloud ? 'In the cloud' : `${cur.runner} (${osLabel(cur.os)})`], ['Folder', cur.dir || 'not said'], ['Subscription', cur.profile || 'default'], ['Tags', a?.tags.join(', ') || 'none'], ['Last seen', `${ago(cur.updated, now.value)} ago`]])}
            </div>
            {ProjectStrip(cur)}
            <div class="tab-body grow">
                <div>
                    <div class="xs dim">It says</div>
                    <div>{a?.status || 'Nothing yet.'}</div>
                </div>
                <div class="muted sm">{cloud ? 'It runs in the cloud and joined on its own, so its chat isn’t here. ' : 'It runs in a terminal of your own, so its chat isn’t here. '}{(a?.profile ?? '').startsWith('codex') ? 'It is a Codex session: messages reach it through its relay while it runs.' : 'It hears messages while its crew watch runs.'}</div>
                {cloud && a?.link && <a href={a.link} target="_blank" rel="noreferrer">Open it on claude.ai</a>}
                <div class="own-msgs">
                    <div class="xs dim">Messages, newest first</div>
                    {msgs.map(MessageRow)}
                    {msgs.length === 0 && <div class="muted sm">{read ? 'None to or from it lately.' : 'Reading…'}</div>}
                </div>
            </div>
            <div class="composer-wrap">
                <form
                    class="composer"
                    onSubmit={async (e: Event) => {
                        e.preventDefault();
                        if (talk.text.trim() && (await act('send', { to: cur.id, text: talk.text }))) {
                            talk.text = '';
                            await loadMessages();
                        }
                    }}
                >
                    <label class="sr-only" for="own-box">Message to {cur.id}</label>
                    <textarea id="own-box" rows={1} placeholder={`Message to ${cur.id}`} model={() => talk.text} onInput={(e: Event) => grow(e.target as HTMLTextAreaElement)} />
                    <button class="send" type="submit" disabled={!talk.text.trim()} aria-label="Send">{Icon('arrow', 18)}</button>
                </form>
            </div>
        </div>
    );
}

/** What starting there means on that machine. */
function cloneHint(repo: string, on: string): string {
    const has = st.repoAt.filter((x) => x.repo === repo.toLowerCase() && x.dir && !x.note);
    if (on && has.some((x) => x.runner === on)) return `${on} has it in ${has.find((x) => x.runner === on)?.dir}.`;
    if (on) return `${on} doesn’t have it yet: crew clones it into the project’s folder first.`;
    return has.length > 0 ? `${has.map((x) => x.runner).join(' and ')} ${has.length === 1 ? 'has' : 'have'} it.` : 'No machine has it yet: crew clones it on the one you choose.';
}

const Facts = (list: [string, string][]) => (
    <dl class="facts">
        {list.map(([k, v]) => (
            <div key={k}>
                <dt>{k}</dt>
                <dd title={v}>{v}</dd>
            </div>
        ))}
    </dl>
);

function SpawnOrEmpty(empty: boolean) {
    if (empty) {
        return (
            <div class="empty-pane">
                <p>Pick a session to follow it, talk to it, or stop it.</p>
                <button class="btn" onClick={() => (ui.spawning = true)}>
                    {Icon('plus', 16)} Start a new session
                </button>
            </div>
        );
    }
    const runner = sp.on ? st.runners.find((x) => x.name === sp.on) : liveRunners.value.length === 1 ? liveRunners.value[0] : undefined;
    const hasCodex = st.profiles.some((p) => profileEngine(p) === 'codex');
    const engine: Engine = hasCodex && sp.on !== CLOUD ? sp.engine : 'claude';
    const profiles = st.profiles.filter((p) => (!runner || p.runner === runner.name) && profileEngine(p) === engine);
    // The menus follow the login it will run on: its models, and the efforts the model takes.
    const rows = sp.profile && sp.profile !== 'any' ? profiles.filter((p) => p.name === sp.profile) : profiles;
    const efforts = effortChoices(engine, sp.model, rows);
    return (
        <form class="pane-body form" onSubmit={spawnSession}>
            <button type="button" class="btn sm back" onClick={backToSessions}>
                ← All sessions
            </button>
            <div class="pane-title">
                {ui.project && Tile(tileOf(ui.project))}
                <h2>New session{ui.project ? ` in ${projectOf(ui.project)?.name ?? ''}` : ''}</h2>
                <button type="button" class="icon-btn" aria-label="Close" onClick={() => (ui.spawning = false)}>
                    {Icon('x', 16)}
                </button>
            </div>
            <label class="field">
                What should the session do?
                <textarea rows={6} placeholder="Goal, what's ruled out, files to look at, and when it counts as done." model={() => sp.prompt} />
            </label>
            <div class="fields">
                {ProjectField(() => sp.project)}
                {hasCodex && sp.on !== CLOUD && (
                    <label class="field">
                        Runs
                        <select
                            value={sp.engine}
                            onChange={(e: Event) => {
                                sp.engine = (e.target as HTMLSelectElement).value as Engine;
                                sp.profile = '';
                                sp.model = '';
                                sp.effort = '';
                            }}
                        >
                            <option value="claude">Claude Code</option>
                            <option value="codex">OpenAI Codex</option>
                        </select>
                    </label>
                )}
                <label class="field">
                    Machine
                    <select model={() => sp.on}>
                        <option value="">{liveRunners.value.length === 1 ? liveRunners.value[0].name : 'Choose…'}</option>
                        {st.runners.map((r) => (
                            <option key={r.name} value={r.name}>
                                {r.name} ({osLabel(r.os)})
                            </option>
                        ))}
                        {engine === 'claude' && <option value={CLOUD}>In the cloud (Claude Code on the web)</option>}
                    </select>
                </label>
                <label class="field">
                    Subscription
                    <select model={() => sp.profile}>
                        <option value="">The machine's default</option>
                        <option value="any">Any ready (most usage left)</option>
                        {profiles.map((p) => (
                            <option key={`${p.runner}/${p.name}`} value={p.name} disabled={p.state !== 'ready'}>
                                {p.name} ({p.state === 'ready' ? `${p.used >= 0 ? `${Math.round(p.used * 100)}% used, ` : ''}${p.running} running` : p.state})
                            </option>
                        ))}
                    </select>
                </label>
                <label class="field">
                    Permission mode
                    <select model={() => sp.mode}>
                        <option value="">{projectOf(ui.project)?.mode ? `Project default (${projectOf(ui.project)?.mode})` : 'Default (bypassPermissions)'}</option>
                        {MODES.map((m) => (
                            <option key={m} value={m}>
                                {m}
                            </option>
                        ))}
                    </select>
                </label>
                <label class="field">
                    Model
                    <select
                        value={sp.model}
                        onChange={(e: Event) => {
                            sp.model = (e.target as HTMLSelectElement).value;
                            if (sp.effort && !effortChoices(engine, sp.model, rows).some(([v]) => v === sp.effort)) sp.effort = '';
                        }}
                    >
                        {modelChoices(engine, rows).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                </label>
                {sp.on !== CLOUD && (
                    <label class="field">
                        Effort
                        <select model={() => sp.effort}>
                            {efforts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                    </label>
                )}
            </div>
            {sp.on === CLOUD ? (
                <label class="field">
                    Repository
                    <input placeholder={projectOf(ui.project) ? `Default: ${projectOf(ui.project)?.cloudRepo || projectOf(ui.project)?.repo || 'none set'}` : "Default: the project's"} list="cloud-repos" model={() => sp.repo} />
                    <datalist id="cloud-repos">{reposOf(ui.project || sp.project).map((r) => <option key={r.repo} value={`https://github.com/${r.repo}`} />)}</datalist>
                </label>
            ) : (
                <>
                {reposOf(ui.project || sp.project).length > 0 && (
                    <div class="fields">
                        <label class="field">
                            Works in
                            <select model={() => sp.at}>
                                <option value="">A folder</option>
                                {reposOf(ui.project || sp.project).map((r) => <option key={r.repo} value={r.repo}>{r.repo}</option>)}
                            </select>
                        </label>
                        {sp.at && (
                            <label class="field">
                                With
                                <select value={sp.here ? 'here' : 'tree'} onChange={(e: Event) => (sp.here = (e.target as HTMLSelectElement).value === 'here')}>
                                    <option value="tree">A worktree and branch of its own</option>
                                    <option value="here">The machine’s main checkout</option>
                                </select>
                            </label>
                        )}
                    </div>
                )}
                {sp.at && <p class="sm muted">{cloneHint(sp.at, sp.on)}</p>}
                {!sp.at && <label class="field">
                    Folder
                    <input class="mono" placeholder={projectOf(ui.project)?.dirs.length ? `One of ${projectOf(ui.project)?.name}'s folders, e.g. ${projectOf(ui.project)?.dirs[0]}` : "Default: the machine's first root"} model={() => sp.dir} />
                </label>}
                </>
            )}
            <div>
                <button class="btn primary" type="submit">
                    Start session
                </button>
            </div>
        </form>
    );
}

const LineView = (l: Line) => {
    if (l.kind === 'assistant')
        return (
            <li key={l.n} class="ln ln-assistant">
                <div class="ln-prose ln-md">{Markdown(l.text)}</div>
            </li>
        );
    if (l.kind === 'user') {
        // "(windows-pc-01-s1) text": said by someone other than who started it; "[crew] ...": crew's own.
        const m = /^\(([^)\s]+)\) ([\s\S]*)$/.exec(l.text);
        const from = m ? m[1] : '';
        const text = m ? m[2] : l.text;
        return (
            <li key={l.n} class={`ln ln-user${text.startsWith('[crew]') ? ' ln-crew' : ''}`}>
                {from && <span class="ln-who">{from}</span>}
                <div class="ln-prose ln-md">{Markdown(text)}</div>
            </li>
        );
    }
    if (l.kind === 'result')
        return (
            <li key={l.n} class="ln ln-result">
                {Icon('check', 14)} {l.text}
            </li>
        );
    return (
        <li key={l.n} class={`ln ln-small ln-${l.kind}`}>
            <span class="ln-kind">{l.kind}</span>
            <span class="ln-text">{l.text}</span>
        </li>
    );
};

// ---- steps, as Claude Code shows them: a run of tool calls is one line ("Ran 2 shell commands,
// read 3 files"), open it for each step and its output; the step running now is said live. ----

const STEP_KINDS = ['tool', 'tool-result', 'tool-error', 'system'];

type Item = { steps: false; agent: false; line: Line } | { steps: true; agent: false; lines: Line[]; key: number } | { steps: false; agent: true; line: Line };

// The session's own lines grouped: runs of steps into one line each, a subagent's start into its
// card (its own lines, marked with its call id, go inside the card).
function group(lines: Line[]): Item[] {
    const out: Item[] = [];
    for (const l of lines) {
        if (l.sub) continue;
        const last = out[out.length - 1];
        if (l.kind === 'agent') {
            out.push({ steps: false, agent: true, line: l });
        } else if (STEP_KINDS.includes(l.kind) && !(l.ref && isAgentResult(lines, l))) {
            if (last && last.steps) last.lines.push(l);
            else out.push({ steps: true, agent: false, lines: [l], key: l.n });
        } else if (!(l.ref && isAgentResult(lines, l))) {
            out.push({ steps: false, agent: false, line: l });
        }
    }
    return out;
}

// A subagent's result is shown in its card, not as a step of the session.
function isAgentResult(lines: Line[], l: Line): boolean {
    return (l.kind === 'tool-result' || l.kind === 'tool-error') && lines.some((x) => x.kind === 'agent' && x.ref === l.ref);
}

type AgentState = { status: 'running' | 'done' | 'failed' | 'background'; result: string; lines: Line[]; steps: number };

function agentState(lines: Line[], a: Line): AgentState {
    const own = lines.filter((l) => l.sub === a.ref);
    const res = lines.find((l) => !l.sub && (l.kind === 'tool-result' || l.kind === 'tool-error') && l.ref === a.ref);
    const bg = a.text.endsWith('(background)');
    // A background subagent's call returns at once ("launched"); it has ended when a later line of
    // the session names its call id (Claude Code's notification when it completes).
    const ended = bg && res ? tr.lines.find((l) => !l.sub && l.n > res.n && l !== res && l.text.includes(a.ref ?? '\u0000')) : undefined;
    const status = !res ? 'running' : res.kind === 'tool-error' ? 'failed' : bg ? (ended ? 'done' : 'background') : 'done';
    const result = bg ? (ended ? ended.text : '') : res ? res.text : '';
    return { status, result, lines: own, steps: own.filter((l) => l.kind === 'tool' || l.kind === 'agent').length };
}

const AGENT_STATUS: Record<string, string> = { running: 'running', done: 'done', failed: 'failed', background: 'in the background' };

// What the session is told when you stop one of its subagents: Claude Code takes no outside call
// to stop one subagent, so the session does it (TaskStop for a background one).
function stopAgentText(a: Line): string {
    return `Stop the subagent "${a.text}" now (its call ${a.ref}). If it runs in the background, stop it with TaskStop; otherwise wind it down without waiting for its result. Then tell me what it had done.`;
}

function AgentCard(cur: Session, a: Line, live: boolean) {
    const st0 = agentState(tr.lines, a);
    const running = st0.status === 'running' || st0.status === 'background';
    return (
        <li key={`agent-${a.n}`} id={`agent-${a.ref}`} class={`ln ln-agent ag-${st0.status}`}>
            <details>
                <summary>
                    {running && live ? <span class="spin" aria-hidden="true" /> : <span class="ag-icon" aria-hidden="true">{Icon(st0.status === 'failed' ? 'x' : 'check', 13)}</span>}
                    <span class="ag-kind">subagent</span>
                    <span class="ag-title">{a.text.replace(/ \(background\)$/, '')}</span>
                    <span class={`chip ag-chip ag-${st0.status}`}>{AGENT_STATUS[st0.status]}</span>
                    <span class="dim step-count">{plural(st0.steps, 'step')}</span>
                </summary>
                <div class="ag-body">
                    {st0.lines.length === 0 && <div class="dim">No steps shown yet{st0.status === 'background' ? ' (it reports when it ends)' : ''}.</div>}
                    <ol class="transcript nested">
                        {group(st0.lines.map((l) => ({ ...l, sub: undefined }))).map((it) =>
                            it.agent ? LineView(it.line) : it.steps ? StepsView(it.lines, it.key, false) : LineView(it.line),
                        )}
                    </ol>
                    {st0.result && (
                        <div class="ag-result">
                            <span class="dim">Result:</span> {Markdown(st0.result)}
                        </div>
                    )}
                </div>
            </details>
            {running && live && (
                <button
                    class="btn sm ghost ag-stop"
                    title="Claude Code can't stop one subagent from outside: this asks the session to stop it"
                    onClick={() => act('say', { session: cur.id, text: stopAgentText(a) })}
                >
                    Stop it
                </button>
            )}
        </li>
    );
}

// A tool line is "Name: what" (a subagent's has a "[name] " prefix).
function toolOf(l: Line): { name: string; what: string } {
    const t = l.text.replace(/^\[[^\]]*\]\s*/, '');
    const cut = t.indexOf(': ');
    return cut > 0 ? { name: t.slice(0, cut), what: t.slice(cut + 2) } : { name: t, what: '' };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// [done verb, running verb, noun]
const TOOL_WORDS: Record<string, [string, string, string]> = {
    Bash: ['Ran', 'Running', 'shell command'],
    Read: ['Read', 'Reading', 'file'],
    Edit: ['Edited', 'Editing', 'file'],
    MultiEdit: ['Edited', 'Editing', 'file'],
    Write: ['Wrote', 'Writing', 'file'],
    NotebookEdit: ['Edited', 'Editing', 'notebook'],
    Grep: ['Searched', 'Searching', 'time'],
    Glob: ['Searched', 'Searching', 'time'],
    WebFetch: ['Fetched', 'Fetching', 'page'],
    WebSearch: ['Searched the web', 'Searching the web', 'time'],
    Task: ['Ran', 'Running', 'agent'],
    Agent: ['Ran', 'Running', 'agent'],
    Monitor: ['Started', 'Starting', 'watch', ],
    TodoWrite: ['Updated', 'Updating', 'todo list'],
};

function stepsSummary(lines: Line[]): string {
    const counts = new Map<string, number>();
    let failed = 0;
    for (const l of lines) {
        if (l.kind === 'tool') {
            const name = toolOf(l).name;
            const words = TOOL_WORDS[name];
            const key = words ? `${words[0]}|${words[2]}` : `Used|${name}`;
            counts.set(key, (counts.get(key) ?? 0) + 1);
        } else if (l.kind === 'tool-error') failed++;
    }
    const parts: string[] = [];
    for (const [key, n] of counts) {
        const [verb, noun] = key.split('|');
        parts.push(verb === 'Used' ? `used ${noun}${n > 1 ? ` ×${n}` : ''}` : `${verb.toLowerCase()} ${plural(n, noun)}`);
    }
    if (parts.length === 0) return lines.length === 1 ? lines[0].text.slice(0, 120) : plural(lines.length, 'note');
    const text = parts.join(', ');
    return `${text[0].toUpperCase()}${text.slice(1)}${failed > 0 ? ` (${failed} failed)` : ''}`;
}

// "Running 1 shell command… git status": the step the session is on now.
function runningNow(lines: Line[]): string {
    const tools = lines.filter((l) => l.kind === 'tool');
    const last = tools[tools.length - 1];
    if (!last) return 'Working…';
    const { name, what } = toolOf(last);
    const words = TOOL_WORDS[name];
    const head = words ? `${words[1]} ${words[2] === 'time' ? '' : `1 ${words[2]}`}`.trim() : `Using ${name}`;
    return `${head}…${what ? ` ${what.length > 90 ? `${what.slice(0, 89)}…` : what}` : ''}`;
}

const StepLine = (l: Line) => (
    <li key={l.n} class={`step step-${l.kind}`}>
        {l.kind === 'tool' ? (
            <span class="step-tool">{l.text}</span>
        ) : (
            <pre class="step-out">{l.text}</pre>
        )}
    </li>
);

function StepsView(lines: Line[], key: number, live: boolean) {
    return (
        <li key={`steps-${key}`} class={`ln ln-steps ${live ? 'live' : ''}`}>
            <details>
                <summary>
                    {live ? <span class="spin" aria-hidden="true" /> : <span class="step-dot" aria-hidden="true" />}
                    <span>{live ? runningNow(lines) : stepsSummary(lines)}</span>
                    <span class="dim step-count">{plural(lines.filter((l) => l.kind === 'tool').length, 'step')}</span>
                </summary>
                <ol class="steps">{lines.map(StepLine)}</ol>
            </details>
        </li>
    );
}

// "2m 27s": how long the current turn has run.
function elapsed(ms: number): string {
    const s = Math.max(0, Math.floor(ms / 1000));
    return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

function Transcript(cur: Session) {
    const items = group(tr.lines);
    const working = cur.status === 'working' || cur.status === 'starting';
    const lastUser = [...tr.lines].reverse().find((l) => l.kind === 'user');
    const since = lastUser ? lastUser.at : cur.created;
    return (
        <ol class="transcript" aria-label="Transcript">
            {tr.lines.length === 0 && <li class="dim ln">No transcript yet.</li>}
            {items.map((it, i) =>
                it.agent ? AgentCard(cur, it.line, !ended(cur)) : it.steps ? StepsView(it.lines, it.key, working && i === items.length - 1) : LineView(it.line),
            )}
            {working && (
                <li class="ln working" aria-live="polite">
                    <span class="spin" aria-hidden="true" /> Working… ({elapsed(now.value - since)} · {plural(cur.steps ?? 0, 'step')})
                </li>
            )}
        </ol>
    );
}

// "312k", "1.2M"
export function tok(n: number): string {
    return n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`;
}

// How full the session's context is, against the limit where it hands over to a fresh one.
function ContextBar(cur: Session) {
    const ctx = cur.context ?? 0;
    if (ctx <= 0) return null;
    const limit = st.contextLimit;
    const pct = limit > 0 ? Math.min(100, (ctx / limit) * 100) : 0;
    const level = pct >= 100 ? 'bad' : pct >= 80 ? 'warn' : 'ok';
    return (
        <div class="ctx" title={limit > 0 ? `At ${tok(limit)} it hands over to a fresh session with its notes (CREW_CONTEXT_LIMIT)` : 'No context limit set'}>
            <div class="ctx-label">
                <span>Context</span>
                <b>{tok(ctx)}</b>
                {limit > 0 && <span class="dim">of {tok(limit)}{pct >= 100 ? ': handing over' : ''}</span>}
            </div>
            {limit > 0 && (
                <div class="ctx-track" role="meter" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={ctx} aria-label="Context used">
                    <div class={`ctx-fill ${level}`} style={`width:${pct}%`} />
                </div>
            )}
        </div>
    );
}

// Claude's own subagents in this session (its Agent/Task tool), with where each is.
function SubagentStrip(cur: Session) {
    const agents = tr.lines.filter((l) => l.kind === 'agent' && !l.sub);
    if (agents.length === 0) return null;
    const live = !ended(cur);
    return (
        <div class="pane-strip sub-strip">
            <span class="subhead inline">Subagents</span>
            {agents.map((a) => {
                const s0 = agentState(tr.lines, a);
                return (
                    <div key={a.n} class="worker">
                        <a class="linkish" href={`#agent-${a.ref}`} onClick={(e: Event) => { e.preventDefault(); document.getElementById(`agent-${a.ref}`)?.scrollIntoView({ block: 'center' }); }}>
                            {a.text.replace(/ \(background\)$/, '')}
                        </a>
                        <span class={`chip ag-chip ag-${s0.status}`}>{AGENT_STATUS[s0.status]}</span>
                        <span class="dim">{plural(s0.steps, 'step')}</span>
                        {live && (s0.status === 'running' || s0.status === 'background') && (
                            <button class="btn sm ghost" onClick={() => act('say', { session: cur.id, text: stopAgentText(a) })}>
                                Stop it
                            </button>
                        )}
                    </div>
                );
            })}
        </div>
    );
}

/** "you", or the session that started it and what it is. */
function whoStarted(s: Session): string {
    if (!s.by || s.by === 'operator') return 'you';
    const boss = st.sessions.find((x) => x.agent === s.by);
    return `${short(s.by)}${boss?.role === 'coordinator' ? ' (coordinator)' : ''}`;
}

function Detail(cur: Session, workers: Session[]) {
    const live = !ended(cur);
    // Asked to wind down and hand over, and it hasn't (nor been told otherwise since): shown for
    // a few hours, with when; after that it has plainly carried on.
    const winding = live && (cur.relievedAt ?? 0) > 0 && now.value - (cur.relievedAt ?? 0) < 6 * 3600000;
    const WorkerRow = (w: Session) => (
                        <div key={w.id} class="worker">
                            <button class="linkish" onClick={() => go('sessions', w.id)}>
                                <span class="mono dim">{w.id}</span> <span title={w.title}>{nameOf(w)}</span>
                            </button>
                            <span class={`chip st-${w.status}`}>{STATUS_TEXT[w.status] ?? w.status}</span>
                            <span class="dim">{w.profile || 'default'} · {money(w.cost)}{(w.context ?? 0) > 0 ? ` · ${tok(w.context ?? 0)}` : ''}</span>
                            {!ended(w) && (
                                <span class="worker-ctl">
                                    <button
                                        class="btn sm ghost"
                                        onClick={() => {
                                            const text = prompt(`Message to ${w.id}`);
                                            if (text && text.trim()) act('say', { session: w.id, text });
                                        }}
                                    >
                                        Message
                                    </button>
                                    {w.status === 'working' && (
                                        <button class="btn sm ghost" onClick={() => act('interrupt', { session: w.id })} title="Stop its current turn">
                                            Interrupt
                                        </button>
                                    )}
                                    <button class="btn sm ghost" onClick={() => confirm(`Stop ${w.id}?`) && act('stop', { session: w.id })}>
                                        Stop
                                    </button>
                                </span>
                            )}
                        </div>
    );

    const cloud = cur.role === 'cloud';
    const page = cloud ? cloudUrl(cur.claudeId) : '';
    const meta: [string, string][] = cloud ? [
        ['Cloud session', cur.claudeId || 'not started yet'],
        ['Repository', cur.dir],
        ['Started through', `${cur.runner} / ${cur.profile || 'default'}`],
        ['Model', cur.model ? modelLabel(cur.model) : 'the routine\'s default'],
        ['Crew name', cur.agent || '— (not joined yet)'],
        ['Started by', cur.by],
        ['Started', new Date(cur.created).toLocaleString()],
    ] : [
        ['Runner', `${cur.runner}${cur.os ? ` (${osLabel(cur.os)})` : ''}`],
        ['Crew name', cur.agent || '—'],
        ['Started by', cur.by],
        ['Profile', cur.profile || 'default'],
        ['Mode', cur.mode],
        ['Runs', ENGINE_LABEL[sessionEngine(cur)]],
        ['Model', `${sessionModel(cur)}${cur.wantModel ? ` (asked ${modelLabel(cur.wantModel)}: its week is used up, back when it resets)` : ''}`],
        ['Effort', cur.effort || (st.defaultEffort ? `crew default (${st.defaultEffort})` : 'Claude Code default')],
        ['Folder', cur.dir],
        ['Cost', money(cur.cost)],
        ['Work', `${cur.turns} turns · ${cur.steps ?? 0} steps`],
        ['Tokens', `${tok(cur.tokensOut ?? 0)} out · ${tok(cur.tokensSpent ?? 0)} in all`],
        ['Started', new Date(cur.created).toLocaleString()],
    ];
    const handoffs = st.handoffs.filter((h) => h.toSession === cur.id);
    const running = workers.filter((w) => !ended(w));
    const previews = st.previews.filter((p) => p.session === cur.id);
    const openPreviews = previews.filter((p) => !previewOver(p)).length;
    // A tab this session doesn't have (it started no workers, took over from nobody): its chat.
    const tab: SessTab = (ui.sessTab === 'workers' && workers.length === 0) || (ui.sessTab === 'handoffs' && handoffs.length === 0) || (ui.sessTab === 'preview' && cloud) ? 'chat' : ui.sessTab;
    const TabBtn = (id: SessTab, label: string) => (
        <button key={id} role="tab" aria-selected={tab === id ? 'true' : 'false'} class={tab === id ? 'on' : ''} onClick={() => { ui.sessTab = id; if (id === 'chat') toBottom(); }}>
            {label}
        </button>
    );
    const movable = st.projects.length > 0 && openProjects.value.some((x) => x.row.id !== cur.project);
    const giveName = () => {
        const name = prompt(`What should ${cur.id} be called?`, nameOf(cur))?.trim();
        if (name) act('rename', { session: cur.id, title: name }).then(refresh);
    };
    const handOver = () => confirm(live ? `Hand ${cur.id} over now, from its transcript?` : `Continue ${cur.id}'s work in a new session?`) && act('relieve', { session: cur.id, force: true }).then(refresh);
    return (
        <div class="detail">
            <div class="detail-top">
                <div class="top-row">
                    <button class="btn sm ghost back" onClick={backToSessions} aria-label="All sessions">
                        ←
                    </button>
                    <span class="mono dim">{cur.id}</span>
                    <h2 class="detail-title" title={cur.title}>
                        {cur.role === 'coordinator' ? `${projectOf(cur.project)?.name ?? ''} coordinator`.trim().replace(/^c/, 'C') : nameOf(cur) || '(untitled)'}
                    </h2>
                    <span class={`chip st-${cur.status}`}>{STATUS_TEXT[cur.status] ?? cur.status}</span>
                    <span class="top-actions">
                        {!cloud && cur.status === 'working' && (
                            <button class="btn sm" onClick={() => act('interrupt', { session: cur.id })} title="Stops the turn it is on; the session stays">
                                Interrupt
                            </button>
                        )}
                        <details class="menu">
                            <summary class="btn sm ghost" aria-label="More actions">
                                {Icon('menu', 16)}
                            </summary>
                            {cloud ? (
                            <div class="menu-list" role="menu">
                                {page && (
                                    <a role="menuitem" class="menu-link" href={page} target="_blank" rel="noreferrer">
                                        Open on claude.ai {Icon('external', 12)}
                                    </a>
                                )}
                                <button role="menuitem" title="What it is called in lists" onClick={giveName}>
                                    Rename
                                </button>
                                {live && (
                                    <button role="menuitem" title="It finishes or undoes its step, pushes, reports, and leaves the crew" onClick={() => confirm(`Stop ${cur.id}? It pushes its work, reports and leaves the crew.`) && act('stop', { session: cur.id })}>
                                        Stop (it pushes, reports and leaves)
                                    </button>
                                )}
                                {!live && page && (
                                    <a role="menuitem" class="menu-link" href={page} target="_blank" rel="noreferrer" title="claude.ai has no way for crew to archive a session: on its page, ⋯ then Archive">
                                        Archive on claude.ai (⋯ → Archive) {Icon('external', 12)}
                                    </a>
                                )}
                                {!live && (
                                    <button role="menuitem" class="danger" onClick={() => confirm(`Remove ${cur.id} from the hub? Its chat here goes; the claude.ai session stays until you archive it there.`) && act('session-remove', { session: cur.id }).then(() => { backToSessions(); refresh(); })}>
                                        Remove from crew
                                    </button>
                                )}
                            </div>
                            ) : (
                            <div class="menu-list" role="menu">
                                {live && (
                                    <button role="menuitem" title="It winds down: commits, writes notes, and a fresh session takes over" onClick={() => act('relieve', { session: cur.id }).then(refresh)}>
                                        Relieve (it hands over)
                                    </button>
                                )}
                                <button role="menuitem" onClick={handOver}>
                                    {live ? 'Hand over now, from its transcript' : 'Continue in a new session'}
                                </button>
                                {cur.role !== 'coordinator' && (
                                    <button role="menuitem" title="What it is called in lists; one that takes over from it keeps the name" onClick={giveName}>
                                        Rename
                                    </button>
                                )}
                                {live && cur.role !== 'coordinator' && !coordinatorOf(cur.project ?? '') && (
                                    <button role="menuitem" title="What is sent to the coordinator reaches it" onClick={() => act('coordinator-set', { session: cur.id }).then(refresh)}>
                                        Make it the coordinator
                                    </button>
                                )}
                                {movable && (
                                    <button role="menuitem" onClick={() => { ui.sessTab = 'details'; ui.moving = true; }}>
                                        {cur.project ? 'Move to another project' : 'Put it in a project'}
                                    </button>
                                )}
                                {live && (
                                    <button role="menuitem" title="A message resumes it later" onClick={() => confirm(`Stop ${cur.id}? A message resumes it later.`) && act('stop', { session: cur.id }).then(refresh)}>
                                        Stop
                                    </button>
                                )}
                                {live && (
                                    <button role="menuitem" class="danger" title="Ends it at once" onClick={() => confirm(`Kill ${cur.id} now, mid-step?`) && act('kill', { session: cur.id }).then(refresh)}>
                                        Kill now, mid-step
                                    </button>
                                )}
                                {!live && (
                                    <button
                                        role="menuitem"
                                        class="danger"
                                        onClick={() => confirm(`Remove ${cur.id}? Its transcript goes.`) && act('session-remove', { session: cur.id }).then(() => { backToSessions(); refresh(); })}
                                    >
                                        Remove
                                    </button>
                                )}
                            </div>
                            )}
                        </details>
                    </span>
                </div>
                {/* One quiet line, so the chat keeps the room; the rest is under Details. */}
                <div class="top-facts dim sm">
                    {cloud && <span class="pill cloud">cloud</span>}
                    {cloud && cur.agent && <span class="mono">as {cur.agent}</span>}
                    <span title={cloud ? 'Started through this machine' : `Runs on ${cur.runner}${cur.os ? ` (${osLabel(cur.os)})` : ''}`}>{cur.runner}</span>
                    <span title="Subscription">{cur.profile || 'default'}</span>
                    <span class={cur.wantModel ? 'warn' : ''} title="Model">{cloud ? (cur.model ? modelLabel(cur.model) : 'default model') : sessionModel(cur)}</span>
                    {!cloud && <span title="Cost so far">{money(cur.cost)}</span>}
                    {(cur.context ?? 0) > 0 && <span class={st.contextLimit > 0 && (cur.context ?? 0) >= st.contextLimit * 0.8 ? 'warn' : ''} title="Tokens in its context now">{tok(cur.context ?? 0)} context</span>}
                    {whoStarted(cur) !== 'you' && <span>by {whoStarted(cur)}</span>}
                    {page && (
                        <a href={page} target="_blank" rel="noreferrer">
                            open on claude.ai {Icon('external', 11)}
                        </a>
                    )}
                    {cur.continues && (
                        <a href={`#/sessions/${cur.continues}`} onClick={(e: Event) => { e.preventDefault(); go('sessions', cur.continues as string); }}>
                            continues {cur.continues}
                        </a>
                    )}
                </div>
                <nav class="tabs" role="tablist" aria-label="Session">
                    {TabBtn('chat', 'Chat')}
                    {!cloud && TabBtn('preview', openPreviews > 0 ? `Preview ${openPreviews}` : 'Preview')}
                    {TabBtn('details', 'Details')}
                    {workers.length > 0 && TabBtn('workers', `Workers ${running.length}${workers.length > running.length ? `/${workers.length}` : ''}`)}
                    {handoffs.length > 0 && TabBtn('handoffs', `Handoffs ${handoffs.length}`)}
                </nav>
            </div>

            {tab === 'chat' && (
                <div class="chat">
                    {Transcript(cur)}
                    {Composer(cur, live, winding)}
                </div>
            )}

            {tab === 'preview' && (
                <div class="tab-body">
                    <div class="muted sm">Open a web server this session runs on {cur.runner}, from any device. Only browsers that open it from here get in.</div>
                    {previews.map(PreviewRow)}
                    {PreviewForm(cur.runner, cur.id, portsIn(tr.id === cur.id ? tr.lines.map((l) => l.text) : []))}
                </div>
            )}

            {tab === 'details' && (
                <div class="tab-body">
                    {ProjectStrip(cur)}
                    <dl class="meta">
                        {meta.map(([k, v]) => (
                            <div key={k}>
                                <dt>{k}</dt>
                                <dd class="mono" title={v}>
                                    {v}
                                </dd>
                            </div>
                        ))}
                    </dl>
                    {ContextBar(cur)}
                    {cur.exit && <div class="bad sm">{cur.exit}</div>}
                    {SubagentStrip(cur)}
                </div>
            )}

            {tab === 'workers' && (
                <div class="tab-body workers">
                    {running.map((w) => WorkerRow(w))}
                    {running.length === 0 && <span class="dim sm">None running.</span>}
                    {workers.some((w) => ended(w)) && (
                        <details class="ended-workers">
                            <summary class="dim sm">
                                {workers.length - running.length} ended ({summary(workers.filter((w) => ended(w)))}): Clear ended removes them
                            </summary>
                            {workers.filter((w) => ended(w)).map((w) => WorkerRow(w))}
                        </details>
                    )}
                </div>
            )}

            {tab === 'handoffs' && (
                <div class="tab-body">
                    {handoffs.map((h) => (
                        <details key={h.id} class="handoff" open={handoffs.length === 1}>
                            <summary>
                                Handoff #{h.id} from {h.from}
                                {h.auto ? ` (${h.auto})` : ''}: {h.tasks.length} task(s), {h.sessions.length} session(s)
                            </summary>
                            <pre class="body">{h.notes}</pre>
                        </details>
                    ))}
                </div>
            )}
        </div>
    );
}

// The message box, as in Claude's own chat: one rounded box under the conversation, Enter sends
// (Shift+Enter: a new line), the model and what the session is doing below it. What it should
// know first (ended, asked to hand over) sits just above it.
function Composer(cur: Session, live: boolean, winding: boolean) {
    const codex = sessionEngine(cur) === 'codex';
    const rows = st.profiles.filter((p) => p.runner === cur.runner && p.name === (cur.profile ?? ''));
    const send = (e: Event) => sayToSession(e);
    const cloud = cur.role === 'cloud';
    if (cloud) {
        const page = cloudUrl(cur.claudeId);
        return (
            <div class="composer-wrap">
                <div class={`notice${live ? '' : ' warn'}`}>
                    {live
                        ? 'A cloud session: what you send goes into its chat on claude.ai (through the runner that started it); its replies show here at the end of each of its turns.'
                        : `${cur.exit || cur.status}. If it tries to go on, crew tells it that it is done; writing to it here opens it again. Crew can't archive a claude.ai session; `}
                    {!live && page && (
                        <a href={page} target="_blank" rel="noreferrer">
                            open it on claude.ai and archive it (⋯ → Archive)
                        </a>
                    )}
                </div>
                {cur.claudeId && (
                    <form class="composer" onSubmit={send}>
                        <label class="sr-only" for="say-box">
                            Message to {cur.id}
                        </label>
                        <textarea
                            id="say-box"
                            rows={1}
                            placeholder={`Message to ${cur.id} on claude.ai…`}
                            model={() => talk.text}
                            onInput={(e: Event) => grow(e.target as HTMLTextAreaElement)}
                            onKeyDown={(e: KeyboardEvent) => {
                                if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                                    e.preventDefault();
                                    send(e);
                                }
                            }}
                        />
                        <button class="send" type="submit" disabled={talk.busy || !talk.text.trim()} aria-label="Send" title="Send (Enter)">
                            {Icon('arrow', 18)}
                        </button>
                    </form>
                )}
                {talk.error && (
                    <div class="err send-err" role="alert">
                        Not sent: {talk.error}. Your message is still in the box; Enter tries again.
                    </div>
                )}
            </div>
        );
    }
    return (
        <div class="composer-wrap">
            {!live && (
                <div class="notice">
                    {cur.exit ? `${STATUS_TEXT[cur.status] ?? cur.status}: ${cur.exit}. ` : `${STATUS_TEXT[cur.status] ?? cur.status}. `}A message resumes it.
                </div>
            )}
            {winding && (
                <div class="notice warn">
                    Asked to hand over {ago(cur.relievedAt ?? 0, now.value)} ago. A message from you ends that.
                </div>
            )}
            {talk.images.length > 0 && (
                <div class="pasted" aria-label="Images to send">
                    {talk.images.map((im, i) => (
                        <span key={i} class="thumb">
                            <img src={im.preview} alt={`image ${i + 1}`} />
                            <button type="button" class="thumb-x" title="Leave this image out" aria-label={`Remove image ${i + 1}`} onClick={() => dropImage(i)}>
                                {Icon('x', 12)}
                            </button>
                        </span>
                    ))}
                </div>
            )}
            <form class="composer" onSubmit={send} onDragOver={(e: DragEvent) => e.preventDefault()} onDrop={onDrop}>
                <label class="sr-only" for="say-box">
                    Message to {cur.id}
                </label>
                <textarea
                    id="say-box"
                    rows={1}
                    placeholder={live ? `Message to ${cur.id}${cur.project ? ` in ${projectOf(cur.project)?.name ?? ''}` : ''}` : `Say something to resume ${cur.id}`}
                    model={() => talk.text}
                    onPaste={onPaste}
                    onInput={(e: Event) => grow(e.target as HTMLTextAreaElement)}
                    onKeyDown={(e: KeyboardEvent) => {
                        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                            e.preventDefault();
                            send(e);
                        }
                    }}
                />
                <button class="send" type="submit" disabled={talk.busy || (!talk.text.trim() && talk.images.length === 0)} aria-label="Send" title="Send (Enter)">
                    {Icon('arrow', 18)}
                </button>
            </form>
            {talk.error && (
                <div class="err send-err" role="alert">
                    Not sent: {talk.error}. Your message is still in the box; Enter tries again.
                </div>
            )}
            <div class="composer-foot dim sm">
                <span>Enter sends · Shift+Enter new line · paste or drop images</span>
                <label class="ctl-model" title={live ? (codex ? 'Its next turn runs on this model; same conversation' : 'Its next request runs on this model; same conversation') : 'It resumes on this model'}>
                    <span class="sr-only">Model</span>
                    <select
                        value={cur.model}
                        onChange={(e: Event) => {
                            const v = (e.target as HTMLSelectElement).value;
                            if (v !== cur.model) act('session-model', { session: cur.id, model: v }).then(refresh);
                        }}
                    >
                        {modelChoices(sessionEngine(cur), rows).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        {cur.model && !modelChoices(sessionEngine(cur), rows).some(([v]) => v === cur.model) && <option value={cur.model}>{modelLabel(cur.model)}</option>}
                    </select>
                </label>
                <label class="ctl-model" title={live ? (codex ? 'Reasoning effort: Codex takes it with every turn, so it applies from its next turn' : 'Reasoning effort: Claude Code takes it when a session starts, so it applies from its next start (a resume)') : 'It resumes on this effort'}>
                    <span class="sr-only">Effort</span>
                    <select
                        value={cur.effort ?? ''}
                        onChange={(e: Event) => {
                            const v = (e.target as HTMLSelectElement).value;
                            if (v !== (cur.effort ?? '')) act('session-effort', { session: cur.id, effort: v || 'default' }).then(refresh);
                        }}
                    >
                        {effortChoices(sessionEngine(cur), cur.model, rows).map(([v, l]) => <option key={v} value={v}>{l === 'Default effort' ? 'Default effort' : l.startsWith('Crew default') ? l : `${l} effort`}</option>)}
                    </select>
                </label>
            </div>
        </div>
    );
}

// The box grows with what is typed, up to a third of the screen.
function grow(el: HTMLTextAreaElement) {
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, Math.round(window.innerHeight / 3))}px`;
}



function summary(list: Session[]): string {
    const n = new Map<string, number>();
    for (const s of list) n.set(s.status, (n.get(s.status) ?? 0) + 1);
    return [...n.entries()].map(([k, v]) => `${v} ${k}`).join(', ');
}
