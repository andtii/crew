// What needs the operator right now, then how the crew is doing.

import { MODEL_CHOICES, type Alert, type CrewEvent } from '../api';
import {
    st,
    ui,
    now,
    go,
    agents,
    activeAlerts,
    unackedAlerts,
    activeSessions,
    duePrs,
    openTasks,
    claimedTasks,
    liveRunners,
    ackAlert,
    ackAll,
    pickSession,
    coordinator,
    co,
    openCoordinatorForm,
    startCoordinator,
    restartCoordinator,
    act,
    mem,
    MEMORY_NAMES,
    editMemory,
    saveMemory,
    openQuestions,
    withLead,
    other,
    answerQuestion,
    type View, modelChoices } from '../store';
import { Markdown } from '../markdown';
import { ago, liveness, LIVENESS_TEXT, dueSummary, money } from '../util';
import { Icon, Card, Link, Ago, Header } from '../ui';

// Where an alert is fixed, from its key (see src/alerts.velt).
function alertTarget(a: Alert): { view: View; label: string; arg: string } {
    const [kind, rest = ''] = a.key.split(':');
    if (kind === 'mem' || kind === 'disk' || kind === 'cpu' || kind === 'runner') return { view: 'fleet', label: 'See machine', arg: '' };
    if (kind === 'limit' || kind === 'usage' || kind === 'login' || kind === 'capacity') return { view: 'fleet', label: 'See profiles', arg: '' };
    if (kind === 'stuck' || kind === 'ended' || kind === 'waiting') return { view: 'sessions', label: 'Open session', arg: rest };
    if (kind === 'orphans') return { view: 'sessions', label: 'See sessions', arg: '' };
    return { view: 'overview', label: '', arg: '' };
}

const SEV: Record<string, string> = { critical: 'Critical', warning: 'Warning', info: 'Info' };

const AlertRow = (a: Alert) => {
    const t = alertTarget(a);
    return (
        <div key={a.id} class={`alert ${a.acked ? 'acked' : ''}`}>
            <span class={`sev sev-${a.severity}`}>
                <span class="sev-dot" />
                {SEV[a.severity] ?? a.severity}
            </span>
            <div class="alert-body">
                <div class="alert-title">{a.title}</div>
                <div class="alert-text">{a.text}</div>
            </div>
            <span class="dim nowrap" title={new Date(a.firstAt).toLocaleString()}>
                {ago(a.firstAt, now.value)} ago{a.count > 1 ? ` · ${a.count}×` : ''}
            </span>
            {t.label && Link(t.view, t.label, t.arg)}
            {a.acked ? (
                <span class="dim nowrap">acknowledged</span>
            ) : (
                <button class="btn sm" onClick={() => ackAlert(a.id)} title="Quiet until it resolves or gets worse">
                    Ack
                </button>
            )}
        </div>
    );
};

function eventLine(e: CrewEvent): { who: string; text: string; link?: { view: View; label: string; arg: string } } {
    if (e.kind === 'gh') {
        const due = dueSummary(e.text);
        if (due) return { who: 'github', text: due, link: { view: 'prs', label: 'Open queue', arg: '' } };
        return { who: 'github', text: e.text.split('\n')[0] };
    }
    const what = e.kind.replace('task.', '');
    const text = `${what}${e.task > 0 ? ` #${e.task}` : ''}${e.to ? ` → ${e.to}` : ''}: ${e.text.split('\n')[0]}`;
    if (e.task > 0) return { who: e.from, text, link: { view: 'tasks', label: 'Open task', arg: String(e.task) } };
    if (e.kind.startsWith('session')) {
        const id = /\bs\d+\b/.exec(e.text)?.[0];
        if (id) return { who: e.from, text, link: { view: 'sessions', label: 'Open session', arg: id } };
    }
    return { who: e.from, text };
}

// Decisions sessions are waiting for: a picker per question, the recommended option first in
// line; held until someone answers, unless the asker let it decide itself by a time.
function DecisionsCard() {
    const open = openQuestions.value;
    const lead = withLead.value;
    const recent = st.questions.filter((q) => q.status !== 'open').sort((a, b) => b.answeredAt - a.answeredAt).slice(0, 5);
    if (open.length === 0 && recent.length === 0 && lead.length === 0) return null;
    return Card(
        { title: 'Decisions', count: open.length > 0 ? open.length : '', id: 'decisions', class: open.length > 0 ? 'card-urgent' : '' },
        <div>
            {open.length === 0 && <div class="empty-row">{Icon('check', 18)} Nothing waiting for you.</div>}
            {lead.length > 0 && (
                <div class="q-lead dim">
                    With the coordinator first: {lead.map((q) => `q${q.id} (${q.from} asks ${q.to})`).join(', ')}. They come here if it passes them on, or after 30 minutes.
                </div>
            )}
            {open.map((q) => (
                <div key={q.id} class="q">
                    <div class="q-head">
                        <b>q{q.id}</b>{' '}
                        <span class="dim">
                            from {q.from}
                            {q.escalatedBy && (q.escalatedBy === 'crew' ? ', its coordinator didn\'t get to it' : `, passed on by ${q.escalatedBy}`)} · {ago(q.at, now.value)} ago
                        </span>
                        <span class={`dim right ${q.decideAt > 0 ? 'q-timer' : ''}`}>
                            {q.decideAt > 0
                                ? q.decideAt > now.value
                                    ? `decides itself in ${ago(now.value, q.decideAt)}`
                                    : 'deciding now'
                                : 'held until you answer'}
                        </span>
                    </div>
                    <div class="q-text">{Markdown(q.question)}</div>
                    <div class="q-options">
                        {q.options.map((o, i) => (
                            <button
                                key={i}
                                class={`q-opt ${i + 1 === q.recommended ? 'rec' : ''}`}
                                disabled={other.busy === q.id}
                                onClick={() => answerQuestion(q.id, i + 1)}
                            >
                                <span class="q-label">
                                    {o.label}
                                    {i + 1 === q.recommended && <span class="pill coord">Recommended</span>}
                                </span>
                                {o.description && <span class="q-desc">{o.description}</span>}
                            </button>
                        ))}
                    </div>
                    {other.id === q.id ? (
                        <form
                            class="row-gap"
                            onSubmit={(e: Event) => {
                                e.preventDefault();
                                if (other.text.trim()) answerQuestion(q.id, 0, other.text);
                            }}
                        >
                            <input class="full" placeholder="Your answer, in your own words" model={() => other.text} />
                            <button class="btn primary" type="submit" disabled={other.busy === q.id}>Send</button>
                            <button class="btn ghost" type="button" onClick={() => (other.id = 0)}>Cancel</button>
                        </form>
                    ) : (
                        <button class="btn sm ghost" onClick={() => { other.id = q.id; other.text = ''; }}>
                            Other answer…
                        </button>
                    )}
                </div>
            ))}
            {recent.length > 0 && (
                <details class="q-recent">
                    <summary class="dim">Decided recently ({recent.length})</summary>
                    {recent.map((q) => (
                        <div key={q.id} class="q-done">
                            <b>q{q.id}</b> <span class="dim">{q.from}:</span> {q.question}
                            <div>
                                → <b>{q.answer}</b>{' '}
                                <span class="dim">
                                    {q.status === 'decided' ? 'decided itself' : `by ${q.answeredBy}`}, {ago(q.answeredAt, now.value)} ago
                                </span>
                            </div>
                        </div>
                    ))}
                </details>
            )}
        </div>,
    );
}

// The coordinator: who it is, or a way to start one (one click when it ran before).
function CoordinatorCard() {
    const c = coordinator.value;
    const setup = st.coordinatorSetup;
    const runners = liveRunners.value;
    const profiles = st.profiles.filter((p) => p.runner === co.on);
    return Card(
        {
            title: 'Coordinator',
            id: 'coord',
            right: c ? (
                <div class="row-gap">
                    <button class="btn sm" onClick={() => go('sessions', c.id)}>Open</button>
                    <button class="btn sm ghost" title="Wind down and hand over to a fresh coordinator on another subscription" onClick={() => act('relieve', { session: c.id })}>
                        Hand over
                    </button>
                </div>
            ) : (
                !co.open && (
                    <div class="row-gap">
                        {setup && (
                            <button class="btn sm primary" disabled={co.busy} onClick={restartCoordinator} title={`On ${setup.runner}${setup.dir ? ` in ${setup.dir}` : ''}: ${setup.prompt}`}>
                                {co.busy ? 'Starting…' : 'Start again'}
                            </button>
                        )}
                        <button class={`btn sm ${setup ? '' : 'primary'}`} onClick={openCoordinatorForm}>
                            {setup ? 'Change…' : 'Start coordinator'}
                        </button>
                    </div>
                )
            ),
        },
        c ? (
            <div>
            <div class="coord-row">
                <span class={`status s-${c.status}`}>{c.status}</span>
                <b>{c.id}</b> <span class="dim">{c.agent}</span> on {c.runner}/{c.profile || 'default'}
                {c.continues && <span class="dim"> · continues {c.continues}</span>}
                {setup && (
                    <button
                        class={`chip keep ${setup.keep ? 'on' : ''}`}
                        title={setup.keep ? 'crew brings it back after a reboot or crash. Click to stop that.' : 'Click so crew brings it back after a reboot or crash'}
                        onClick={() => act('coordinator-keep', { keep: !setup.keep })}
                    >
                        {setup.keep ? 'kept running' : 'not kept running'}
                    </button>
                )}
                <span class="dim"> · {ago(c.updated, now.value)} ago</span>
            </div>
            {st.coordinatorTodos.length > 0 ? (
                <details class="todos">
                    <summary>
                        <b>{st.coordinatorTodos.length}</b> loose end{st.coordinatorTodos.length === 1 ? '' : 's'} it hasn't followed up{' '}
                        <span class="dim">(it is reminded until each is handled)</span>
                    </summary>
                    <ol>
                        {st.coordinatorTodos.map((t) => (
                            <li key={t.key}>
                                <span class="dim">{ago(t.since, now.value)}</span> {t.text}
                            </li>
                        ))}
                    </ol>
                </details>
            ) : (
                <div class="todos dim">No loose ends: it is following everything up.</div>
            )}
            </div>
        ) : co.open ? (
            <form class="coord-form" onSubmit={startCoordinator}>
                <label>
                    Runner
                    <select model={() => co.on}>
                        {runners.map((r) => <option key={r.name} value={r.name}>{r.name}</option>)}
                    </select>
                </label>
                <label>
                    Profile
                    <select model={() => co.profile}>
                        <option value="any">any (most usage left)</option>
                        {profiles.map((p) => <option key={p.name} value={p.name}>{p.name} ({p.state})</option>)}
                    </select>
                </label>
                <label>
                    Model
                    <select model={() => co.model}>
                        {modelChoices().map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                </label>
                <label class="wide">
                    Directory
                    <input placeholder="the checkout it works in (inside one of the runner's roots)" model={() => co.dir} />
                </label>
                <label class="wide">
                    First message
                    <input placeholder="/maintain" model={() => co.prompt} />
                </label>
                <label class="wide">
                    Tags
                    <input model={() => co.tags} />
                </label>
                <label class="wide check">
                    <input type="checkbox" model={() => co.keep} /> Keep it running: after a reboot (Windows Update), a crash or a runner restart, crew resumes it, or starts a new one
                </label>
                <div class="row-gap wide">
                    <button class="btn primary" type="submit" disabled={co.busy || !co.on || !co.prompt.trim()}>
                        {co.busy ? 'Starting…' : 'Start coordinator'}
                    </button>
                    <button class="btn ghost" type="button" onClick={() => (co.open = false)}>Cancel</button>
                </div>
            </form>
        ) : (
            <div class="empty-row">
                No coordinator running.
                {setup ? ` Last one: ${setup.runner}${setup.dir ? `, ${setup.dir}` : ''}, "${setup.prompt}".` : ' Start one: it runs your first message (e.g. /maintain), hears GitHub and the PR reminders, and passes the role on when it hands over.'}
            </div>
        ),
    );
}

// The memories every coordinator (and every session) is given, editable here.
function MemoryCard() {
    const names = [...MEMORY_NAMES, ...st.memories.map((m) => m.name).filter((n) => !MEMORY_NAMES.includes(n))];
    return Card(
        { title: 'Memory', id: 'memory' },
        <div>
            {names.map((name) => {
                const m = st.memories.find((x) => x.name === name);
                const who = name === 'coordinator' ? 'every coordinator, across handovers' : name === 'crew' ? 'every session crew starts' : 'sessions that read it (crew memory ' + name + ')';
                return (
                    <div key={name} class="mem">
                        <div class="mem-head">
                            <b>{name}</b> <span class="dim">for {who}</span>
                            {m && <span class="dim right">changed {ago(m.updated, now.value)} ago by {m.by}</span>}
                            {mem.editing !== name && (
                                <button class="btn sm ghost" onClick={() => editMemory(name)}>{m ? 'Edit' : 'Write'}</button>
                            )}
                        </div>
                        {mem.editing === name ? (
                            <form onSubmit={saveMemory}>
                                <textarea class="full mem-text" rows={8} model={() => mem.text} placeholder="What it must know: conventions, decisions, what is in flight…" />
                                <div class="row-gap">
                                    <button class="btn primary sm" type="submit" disabled={mem.busy}>{mem.busy ? 'Saving…' : 'Save'}</button>
                                    <button class="btn ghost sm" type="button" onClick={() => (mem.editing = '')}>Cancel</button>
                                </div>
                            </form>
                        ) : m ? (
                            <pre class="mem-body">{m.text}</pre>
                        ) : (
                            <div class="dim mem-body">Empty.</div>
                        )}
                    </div>
                );
            })}
        </div>,
    );
}

export function Overview() {
    const alerts = activeAlerts.value;
    const live = agents.value.filter((a) => liveness(a, now.value) === 'live');
    const lapsed = agents.value.filter((a) => liveness(a, now.value) === 'lapsed');
    const sessions = activeSessions.value;
    const today = st.sessions.filter((s) => now.value - s.created < 86400000);
    const spent = today.reduce((n, s) => n + s.cost, 0);
    const waiting = sessions.filter((s) => s.status === 'idle');
    const due = duePrs.value;
    const late = [...due].sort((a, b) => a.since - b.since);
    const stale = st.runners.filter((r) => r.machine && now.value - r.machine.at > 120000);
    const ready = st.profiles.filter((p) => p.state === 'ready');
    const PR_GROUPS: [string, string][] = [
        ['RE-REVIEW DUE', 'Re-review due'],
        ['REVIEW DUE', 'Review due'],
        ['APPROVED, STALE', 'Approved, pushed since'],
        ['APPROVED, NOT LANDED', 'Approved, not landed'],
    ];
    const sortedAgents = [...agents.value].sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 8);

    return (
        <div class="stack">
            {Header(
                'Overview',
                'What needs you right now, then how the crew is doing.',
                <button class="btn primary" onClick={() => { ui.task = 0; ui.compose = true; go('tasks'); }}>
                    {Icon('plus', 16)} New task
                </button>,
            )}

            {DecisionsCard()}

            {CoordinatorCard()}

            {Card(
                {
                    title: 'Needs attention',
                    count: unackedAlerts.value.length,
                    id: 'attn',
                    right: unackedAlerts.value.length > 1 && (
                        <button class="btn sm ghost" onClick={ackAll}>
                            Acknowledge all
                        </button>
                    ),
                },
                alerts.length === 0 ? (
                    <div class="empty-row">{Icon('check', 18)} All clear. New alerts show up here first.</div>
                ) : (
                    <div>{alerts.map(AlertRow)}</div>
                ),
            )}

            <div class="tiles">
                <a class="tile" href="#/sessions" onClick={(e: Event) => { e.preventDefault(); go('sessions'); }}>
                    <span class="tile-label">Sessions</span>
                    <span class="tile-value">
                        {sessions.length} <small>running</small>
                    </span>
                    <span class="tile-sub">
                        {waiting.length > 0 ? `${waiting.map((s) => s.id).join(', ')} waiting for input · ` : ''}
                        {today.length} today · {money(spent)}
                    </span>
                </a>
                <a class="tile" href="#/tasks" onClick={(e: Event) => { e.preventDefault(); go('tasks'); }}>
                    <span class="tile-label">Tasks</span>
                    <span class="tile-value">
                        {openTasks.value.length} <small>open</small>
                    </span>
                    <span class="tile-sub">
                        {claimedTasks.value.length} in progress · {st.tasks.filter((t) => t.status === 'done').length} done
                    </span>
                </a>
                <a class="tile" href="#/prs" onClick={(e: Event) => { e.preventDefault(); go('prs'); }}>
                    <span class="tile-label">Pull requests</span>
                    <span class={`tile-value ${due.length > 0 ? 'warn' : ''}`}>
                        {due.length} <small>due</small>
                    </span>
                    <span class="tile-sub">
                        of {st.prs.length} open{late.length > 0 ? ` · oldest ${ago(late[0].since, now.value)}` : ''}
                    </span>
                </a>
                <a class="tile" href="#/fleet" onClick={(e: Event) => { e.preventDefault(); go('fleet'); }}>
                    <span class="tile-label">Fleet</span>
                    <span class="tile-value">
                        {live.length} <small>of {agents.value.length} agents live</small>
                    </span>
                    <span class={`tile-sub ${stale.length > 0 || lapsed.length > 0 || (st.profiles.length > 0 && ready.length === 0) ? 'bad' : ''}`}>
                        {lapsed.length > 0 ? `${lapsed.length} watch${lapsed.length === 1 ? '' : 'es'} stopped · ` : ''}
                        {liveRunners.value.length} runners · {ready.length} of {st.profiles.length} profiles ready
                        {stale.length > 0 ? ` · ${stale.map((r) => r.name).join(', ')} stale` : ''}
                    </span>
                </a>
            </div>

            <div class="two">
                {Card(
                    { title: 'Agents', id: 'ov-agents', right: Link('fleet', 'Open fleet') },
                    sortedAgents.length === 0 ? (
                        <div class="empty-row">Nobody yet. In a session: crew join &lt;name&gt; --tags …</div>
                    ) : (
                        <div>
                            {sortedAgents.map((a) => (
                                <a
                                    key={a.name}
                                    class="list-row"
                                    href="#/tasks"
                                    title={`Show ${a.name}'s tasks`}
                                    onClick={(e: Event) => { e.preventDefault(); ui.filter = a.name; go('tasks'); }}
                                >
                                    <span class={`dot ${liveness(a, now.value)}`} title={LIVENESS_TEXT[liveness(a, now.value)]} />
                                    <span class="grow">
                                        <span class="mono strong">{a.name}</span>
                                        <span class="dim sm"> {a.host}</span>
                                        <span class="ellipsis dim block">
                                            {liveness(a, now.value) === 'lapsed' && <span class="warn">watch stopped · </span>}
                                            {a.status || 'idle'}
                                        </span>
                                    </span>
                                    {Ago(a.lastSeen)}
                                </a>
                            ))}
                        </div>
                    ),
                )}

                {Card(
                    {
                        title: 'Review queue',
                        id: 'ov-prs',
                        right: (
                            <span class="row-gap">
                                {st.prsSyncedAt > 0 && <span class="dim sm">from GitHub {ago(st.prsSyncedAt, now.value)} ago</span>}
                                {Link('prs', 'Open queue')}
                            </span>
                        ),
                    },
                    st.prs.length === 0 ? (
                        <div class="empty-row">No pull requests tracked{st.repo ? '' : ' (no repository configured)'}.</div>
                    ) : (
                        <div>
                            <div class="buckets">
                                {PR_GROUPS.map(([status, label]) => {
                                    const n = st.prs.filter((p) => p.status === status && p.due).length;
                                    const pct = due.length > 0 ? Math.round((n / due.length) * 100) : 0;
                                    return (
                                        <a key={status} class="bucket" href="#/prs" onClick={(e: Event) => { e.preventDefault(); go('prs'); }}>
                                            <span>{label}</span>
                                            <span class="meter-bar">
                                                <span class={`meter-fill b-${status.replace(/[^A-Z]+/g, '-').toLowerCase()}`} style={`width:${pct}%`} />
                                            </span>
                                            <span class="strong num">{n}</span>
                                        </a>
                                    );
                                })}
                            </div>
                            {late.length > 0 && <div class="subhead">Waiting longest</div>}
                            {late.slice(0, 3).map((p) => (
                                <a key={p.number} class="list-row" href="#/prs" onClick={(e: Event) => { e.preventDefault(); go('prs'); }}>
                                    <span class="mono accent">#{p.number}</span>
                                    <span class="grow ellipsis">{p.title}</span>
                                    <span class={`strong sm ${now.value - p.since > 86400000 ? 'bad' : 'dim'}`}>{ago(p.since, now.value)}</span>
                                </a>
                            ))}
                        </div>
                    ),
                )}
            </div>

            {Card(
                { title: 'Recent activity', id: 'ov-act', right: <span class="dim sm">newest first</span> },
                st.events.length === 0 ? (
                    <div class="empty-row">Nothing yet.</div>
                ) : (
                    <ol class="feed">
                        {[...st.events].reverse().slice(0, 60).map((e) => {
                            const l = eventLine(e);
                            return (
                                <li key={e.seq} class={`ev ev-${e.kind.replace('.', '-')}`}>
                                    <span class="dim num" title={new Date(e.at).toLocaleString()}>{ago(e.at, now.value)}</span>
                                    <span class="mono strong ellipsis">{l.who}</span>
                                    <span class="ev-text">
                                        {l.text}{' '}
                                        {l.link && (
                                            <a
                                                href={`#/${l.link.view}`}
                                                onClick={(ev: Event) => {
                                                    ev.preventDefault();
                                                    if (l.link!.view === 'sessions' && l.link!.arg) pickSession(l.link!.arg);
                                                    go(l.link!.view, l.link!.arg);
                                                }}
                                            >
                                                {l.link.label}
                                            </a>
                                        )}
                                    </span>
                                </li>
                            );
                        })}
                    </ol>
                ),
            )}
            {MemoryCard()}
        </div>
    );
}

