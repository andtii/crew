// A project at a glance: its coordinator, what is going on, who is there, what they say. A hub
// without projects shows the same about all of it, on Home.

import { st, ui, now, go, act, refresh, co, openCoordinatorForm, startCoordinator, restartCoordinator, lastCoordinator, resumeCoordinator, liveRunners, modelChoices, coordinatorOf, projectOf, said, prsOf, form, pmsg, sendToProject } from '../store';
import { tileOf, leadOf, peopleOf, cloudsOf, prNote, startMemories, memoryName, chars, short, audience } from '../derive';
import { ago } from '../util';
import { Icon, Card, Chip, Header, To } from '../ui';
import { NeedsCard } from './home';

// ---------- the coordinator ----------

function Lead(project: string) {
    const c = coordinatorOf(project);
    const row = projectOf(project);
    const lead = leadOf(project);
    const setup = project ? row?.setup ?? null : st.coordinatorSetup;
    const todos = project ? st.projects.find((p) => p.row.id === project)?.todos ?? [] : st.coordinatorTodos;
    const closed = !!row?.archived;
    const last = c ? null : lastCoordinator(project);
    const right = c ? (
        <>
            <button class="btn" onClick={() => go('sessions', c.id)}>Open</button>
            <button class="btn" title="It winds down and hands over to a fresh coordinator, with its notes" onClick={() => act('relieve', { session: c.id }).then(refresh)}>
                Hand over
            </button>
        </>
    ) : (
        !co.open && !closed && lead.status === 'none' && (
            <>
                {setup && (
                    <button class="btn" onClick={openCoordinatorForm}>Change how it starts</button>
                )}
                {last && (
                    <button class="btn primary" disabled={co.busy} onClick={() => resumeCoordinator(last)} title={`${last.agent} carries on with its whole conversation`}>
                        Resume {last.id}
                    </button>
                )}
                <button class={`btn ${last ? '' : 'primary'}`} disabled={co.busy} onClick={setup ? restartCoordinator : openCoordinatorForm} title={setup ? `On ${setup.runner}${setup.dir ? `, in ${setup.dir}` : ''}: ${setup.prompt}` : ''}>
                    {co.busy ? 'Starting…' : setup ? 'Start a new one' : 'Start a coordinator'}
                </button>
            </>
        )
    );
    const name = row?.name ?? '';
    return (
        <section class="card lead" aria-labelledby="lead" style={project ? `--of:${tileOf(project).color}` : ''}>
            <div class="card-head">
                <h2 id="lead">Coordinator</h2>
                {right}
            </div>
            {co.open && !c ? (
                CoordinatorForm()
            ) : (
                <div class="box">
                    <div class="row-gap wrap tight-gap">
                        {Chip(lead.tone, c?.status === 'idle' ? 'idle' : lead.status)}
                        {lead.where && <span class="mono sm">{lead.where}{c?.profile ? `, subscription ${c.profile}` : ''}</span>}
                    </div>
                    <div class="muted">
                        {c || lead.status !== 'none'
                            ? `${lead.text ? `${lead.text.replace(/[.\s]+$/, '')}. ` : ''}${c && setup ? (setup.keep ? 'Comes back by itself after a crash or a reboot. ' : 'Doesn’t come back by itself after a crash or a reboot. ') : ''}${todos.length === 0 ? 'No loose ends.' : ''}`
                            : last
                            ? `None runs. ${last.agent} stopped ${ago(last.updated, now.value)} ago and can carry on with its whole conversation; a new one starts from the memories only.`
                            : setup
                            ? `None runs. The last one ran on ${setup.runner}${setup.dir ? `, in ${setup.dir}` : ''}, and started with “${setup.prompt.length > 120 ? `${setup.prompt.slice(0, 119)}…` : setup.prompt}”.`
                            : `${peopleOf(project).length === 1 ? 'One session works here alone. ' : ''}Start a coordinator when there is work for several${name ? `; it would only lead ${name}` : ''}.`}
                    </div>
                    {todos.length > 0 && (
                        <details class="todos">
                            <summary>
                                {todos.length} loose end{todos.length === 1 ? '' : 's'} it hasn't followed up <span class="dim">(it is reminded until each is handled)</span>
                            </summary>
                            <ol>
                                {todos.map((t) => (
                                    <li key={t.key}>
                                        <span class="dim">{ago(t.since, now.value)}</span> {t.text}
                                    </li>
                                ))}
                            </ol>
                        </details>
                    )}
                    {lead.status !== 'none' && (
                        <form class="lead-say" onSubmit={(e: Event) => { pmsg.to = 'coordinator'; sendToProject(e); }}>
                            <label class="grow">
                                <span class="sr-only">Message to the coordinator{name ? ` of ${name}` : ''}</span>
                                <input class="full" placeholder="Message to the coordinator" model={() => pmsg.text} />
                            </label>
                            <button class="btn primary" type="submit" disabled={pmsg.busy || !pmsg.text.trim()}>Send</button>
                        </form>
                    )}
                    {c && setup && !project && (
                        <label class="check sm">
                            <input type="checkbox" checked={!!setup.keep} onChange={() => act('coordinator-keep', { keep: !setup.keep, project }).then(refresh)} /> Bring it back after a crash or a reboot
                        </label>
                    )}
                </div>
            )}
        </section>
    );
}

function CoordinatorForm() {
    const profiles = st.profiles.filter((p) => p.runner === co.on);
    return (
        <form class="box form" onSubmit={startCoordinator}>
            <div class="fields">
                <label class="field">
                    Runs on
                    <select model={() => co.on}>
                        {liveRunners.value.map((r) => <option key={r.name} value={r.name}>{r.name}</option>)}
                    </select>
                </label>
                <label class="field">
                    Subscription
                    <select model={() => co.profile}>
                        <option value="any">Any (most usage left)</option>
                        {profiles.map((p) => <option key={p.name} value={p.name}>{p.name} ({p.state})</option>)}
                    </select>
                </label>
                <label class="field">
                    Model
                    <select model={() => co.model}>
                        {modelChoices().map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                </label>
            </div>
            <label class="field">
                Folder
                <input class="mono" placeholder="The checkout it works in, inside one of the machine's roots" model={() => co.dir} />
            </label>
            <label class="field">
                First message
                <input placeholder="/maintain" model={() => co.prompt} />
            </label>
            <label class="field">
                Tags
                <input model={() => co.tags} />
            </label>
            <label class="check sm">
                <input type="checkbox" model={() => co.keep} /> Bring it back after a crash or a reboot
            </label>
            <div class="row-gap">
                <button class="btn primary" type="submit" disabled={co.busy || !co.on || !co.prompt.trim()}>{co.busy ? 'Starting…' : 'Start coordinator'}</button>
                <button class="btn" type="button" onClick={() => (co.open = false)}>Cancel</button>
            </div>
        </form>
    );
}

// ---------- at a glance ----------

function Tiles(project: string) {
    const people = peopleOf(project).filter((p) => p.kind !== 'cloud');
    const working = people.filter((p) => p.tone === 'ok').length;
    const idle = people.length - working;
    const clouds = cloudsOf(project).length;
    const tasks = st.tasks.filter((t) => !project || (t.project ?? '') === project);
    const open = tasks.filter((t) => t.status === 'open').sort((a, b) => a.created - b.created);
    const claimed = tasks.filter((t) => t.status === 'claimed').length;
    const pr = prNote(project);
    const drafts = prsOf(project).filter((p) => p.draft).length;
    const start = startMemories(project);
    const size = start.reduce((n, m) => n + m.text.length, 0);
    const T = (view: 'sessions' | 'tasks' | 'prs' | 'memory', k: string, v: string | number, unit: string, note: string, warn = false) =>
        To(
            { view, project, class: 'tile' },
            <>
                <span class="tile-label">{k}</span>
                <span class={`tile-value ${warn ? 'warn' : ''}`}>
                    {v} <small>{unit}</small>
                </span>
                <span class="tile-sub">{note}</span>
            </>,
        );
    return (
        <section class="tiles" aria-label="At a glance">
            {T('sessions', 'Sessions', working > 0 ? working : idle, working > 0 ? 'working' : 'idle', [working > 0 && idle > 0 ? `${idle} idle` : '', clouds > 0 ? `${clouds} in the cloud` : ''].filter(Boolean).join(', ') || (people.length === 0 ? 'nobody here' : 'none in the cloud'))}
            {T('tasks', 'Tasks', open.length, 'open', open.length > 0 ? `#${open[0].id}, waiting ${ago(open[0].created, now.value)}` : claimed > 0 ? `${claimed} in progress` : 'nothing waiting')}
            {T('prs', 'Pull requests', pr.due > 0 ? pr.due : pr.open, pr.due > 0 ? 'due' : 'open', pr.due > 0 ? `${pr.open} open${drafts > 0 ? `, ${drafts} of them drafts` : ''}` : pr.note.endsWith('open') ? 'none due' : pr.note, pr.due > 0)}
            {T('memory', 'Memory', start.length, 'read by every session', start.length > 0 ? `${start.map(memoryName).join(' and ')}, ${chars(size)} characters` : 'nothing written yet')}
        </section>
    );
}

function Here(project: string) {
    const all = peopleOf(project).filter((p) => p.title !== 'Coordinator');
    return Card(
        { title: 'Who is here', id: 'ov-here', right: To({ view: 'sessions', project, class: 'more' }, 'All sessions') },
        all.length === 0 ? (
            <div class="empty-row">{leadOf(project).status === 'none' ? 'Nobody yet.' : 'Only its coordinator.'}</div>
        ) : (
            <div>
                {all.slice(0, 7).map((a) =>
                    To(
                        { view: 'sessions', arg: a.key, project, class: 'line row' },
                        <>
                            <span class={`dot tone-${a.tone}`} />
                            <span class="grow">
                                <span class="row-gap wrap tight-gap">
                                    <span class="mono sm strong">{a.name}</span>
                                    <span class="xs dim">{a.where}</span>
                                </span>
                                <span class="sm muted ellipsis block">{a.text}</span>
                            </span>
                        </>,
                    ),
                )}
                {all.length > 7 && <div class="card-note">And {all.length - 7} more.</div>}
            </div>
        ),
    );
}

function LatestMessages(project: string) {
    const list = said.project === project ? [...said.list].reverse().slice(0, 5) : [];
    const name = projectOf(project)?.name ?? '';
    return Card(
        { title: 'Latest messages', id: 'ov-said', right: To({ view: 'messages', project, class: 'more' }, 'All messages') },
        list.length === 0 ? (
            <div class="empty-row">No messages{name ? ` in ${name}` : ''} yet.</div>
        ) : (
            <div>
                {list.map((m) => (
                    <div key={m.seq} class="line top">
                        <span class="xs dim line-age" title={new Date(m.at).toLocaleString()}>{ago(m.at, now.value)}</span>
                        <span class="grow">
                            <span class="mono xs strong">{short(m.from)}</span> <span class="xs dim">to {audience(m.to, m.project)}</span>
                            <span class="sm block line-text clamp">{m.text.replace(/^\[from [^\]]*\]\s*/, '')}</span>
                        </span>
                    </div>
                ))}
            </div>
        ),
    );
}

/** Everything below the page's title; '' = a hub without projects. */
export function OverviewBody(project: string) {
    return (
        <>
            {Lead(project)}
            {Tiles(project)}
            <div class="two">
                {Here(project)}
                {LatestMessages(project)}
            </div>
        </>
    );
}

export function Overview(project: string) {
    const p = projectOf(project);
    if (!p) return null;
    return (
        <div class="stack">
            {Header(
                p.name,
                <span class="mono sm dim">{p.repo ? <a class="quiet" href={`https://github.com/${p.repo}`} target="_blank" rel="noreferrer">{p.repo}</a> : 'no repository'}{(p.repos?.length ?? 0) > 1 && <span title={p.repos?.slice(1).map((r) => r.repo).join(', ')}> +{(p.repos?.length ?? 1) - 1} more</span>}</span>,
                <>
                    <button class="btn" onClick={() => { ui.task = 0; form.title = ''; go('tasks'); }}>New task</button>
                    <button class="btn primary" onClick={() => { go('sessions'); ui.spawning = true; }}>{Icon('plus', 16)} New session in {p.name}</button>
                </>,
                { of: tileOf(project), size: 44 },
            )}
            {NeedsCard(project)}
            {OverviewBody(project)}
        </div>
    );
}
