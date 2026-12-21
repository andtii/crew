// Sorting a hub that worked as one into projects. The hub suggests (src/setup.velt); here it is
// checked and changed; one button does it all, and no session stops.

import type { SetupAsk, SetupPlan, SetupProject } from '../api';
import { st, setup, loadSetup, applySetup, openProjects, newProject } from '../store';
import { chars, short, SHARED, tileOf, type Tile as TileInfo } from '../derive';
import { Icon, Card, Header, Tile, To } from '../ui';

// The colours the hub gives projects, in its order (src/projects.velt).
const COLORS = ['#B9A2FF', '#5CCFC0', '#F29BC1', '#F2B36B', '#8FC7FF', '#C5DB74', '#FF9F87', '#D6A8E8'];

const looks = (p: SetupProject, i: number): TileInfo => ({ name: p.name, letter: p.name.slice(0, 1) || '?', color: COLORS[(st.projects.length + i) % COLORS.length] });

/** Changes the plan as a whole, so what shows it sees it. */
function edit(f: (p: SetupPlan) => void) {
    if (!setup.plan) return;
    const next = JSON.parse(JSON.stringify(setup.plan)) as SetupPlan;
    f(next);
    setup.plan = next;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function sessionsLine(p: SetupProject): string {
    const parts = [
        p.running > 0 ? `${plural(p.running, 'crew session')} running` : '',
        p.cloud > 0 ? `${p.cloud} in the cloud` : '',
        p.own > 0 ? `${p.own} in your own terminal` : '',
        p.over > 0 ? `${p.over} ended` : '',
    ].filter(Boolean);
    return `${parts.join(', ') || 'None yet'}${p.lead ? `. ${short(p.lead)} leads it` : ''}`;
}

function memoriesLine(p: SetupProject): string {
    if (p.memories.length === 0) return 'None yet';
    return `${p.memories.length}, with ${chars(p.memories.reduce((n, m) => n + m.chars, 0))} characters`;
}

function ProjectCard(p: SetupProject, i: number) {
    const open = setup.edit === p.id;
    return (
        <article key={p.id} class="card proj">
            <div class="proj-top" style={`border-top-color:${looks(p, i).color}`}>
                {Tile(looks(p, i), 32)}
                <span class="grow">
                    <span class="proj-name">{p.name}</span>
                    <span class="mono xs dim block ellipsis">{p.repo || 'no repository'}</span>
                </span>
                <button class="btn" type="button" aria-expanded={open ? 'true' : 'false'} onClick={() => (setup.edit = open ? '' : p.id)}>{open ? 'Done' : 'Edit'}</button>
            </div>
            {open ? (
                <div class="box form">
                    <label class="field">
                        Name
                        <input value={p.name} onInput={(e: Event) => { const v = (e.target as HTMLInputElement).value; edit((x) => (x.projects[i].name = v)); }} />
                    </label>
                    <label class="field">
                        Repository
                        <input class="mono" value={p.repo} onInput={(e: Event) => { const v = (e.target as HTMLInputElement).value; edit((x) => (x.projects[i].repo = v)); }} />
                    </label>
                    <label class="field">
                        Folders, one on each line
                        <textarea class="mono sm" rows={3} value={p.dirs.join('\n')} onInput={(e: Event) => { const v = (e.target as HTMLTextAreaElement).value; edit((x) => (x.projects[i].dirs = v.split('\n'))); }} />
                    </label>
                    <div>
                        <button class="btn sm ghost" type="button" onClick={() => drop(p, i)}>Leave this one out</button>
                    </div>
                </div>
            ) : (
                <dl class="setup-facts">
                    <div><dt>Sessions</dt><dd>{sessionsLine(p)}</dd></div>
                    <div><dt>Memories</dt><dd>{memoriesLine(p)}</dd></div>
                    <div><dt>Pull requests</dt><dd>{!p.repo ? 'No repository' : p.prs < 0 ? 'Not followed until now' : `${p.prs} open, followed already`}</dd></div>
                    <div><dt>Folders</dt><dd class="mono xs">{p.dirs.filter(Boolean).map((d) => <span key={d} class="block">{d}</span>)}{p.dirs.length === 0 ? 'None seen' : ''}</dd></div>
                </dl>
            )}
        </article>
    );
}

/** A suggestion left out: what would have gone there is yours to place. */
function drop(p: SetupProject, i: number) {
    setup.edit = '';
    edit((x) => {
        x.projects.splice(i, 1);
        for (const a of x.asks) if (a.project === p.id) a.project = '';
    });
}

const why = (from: string, to: string, name: string, others: string[]): string => {
    const rest = others.length === 0 ? 'other projects' : others.join(' and ');
    if (to === 'crew') return from === 'crew' ? `${rest} no longer read ${name}’s rules at their start` : `every ${name} session gets it by itself, without being told to open it`;
    if (to === 'coordinator') return `only ${name}’s coordinator is told what it leads`;
    return `it stays where ${name}’s sessions look for it`;
};

export function Setup() {
    const plan = setup.plan;
    const done = setup.done;
    const some = st.projects.length > 0;
    if (setup.error || !plan) {
        return (
            <div class="stack">
                {Header('Sort what is here into projects', setup.error ? 'The hub couldn’t look through what it has.' : 'Looking at repositories, folders and memories…')}
                {setup.error && (
                    <div class="note-bar">
                        <span class="grow">{setup.error}</span>
                        <button class="btn sm" onClick={loadSetup}>Try again</button>
                    </div>
                )}
            </div>
        );
    }
    if (done && done.problems.length > 0) {
        return (
            <div class="stack">
                {Header('Sorted, with something left', `${done.projects.length > 0 ? `${plural(done.projects.length, 'project')} made. ` : ''}${plural(done.moved, 'session')} moved.`, To({ view: 'home', class: 'btn primary' }, 'Go to Home'))}
                {Card(
                    { title: 'Not moved', count: done.problems.length, id: 'su-left' },
                    <div>{done.problems.map((p) => <div key={p} class="line sm">{p}</div>)}</div>,
                )}
            </div>
        );
    }
    const n = plan.projects.length;
    const left = plan.asks.filter((a) => !a.project).length;
    const placed = plan.asks.length - left;
    const go = n > 0 ? `Create ${plural(n, 'project')}${left > 0 ? `, place ${left} later` : ''}` : placed > 0 ? `Place ${placed}${left > 0 ? `, ${left} later` : ''}` : 'Nothing to do yet';
    const targets: { id: string; tile: TileInfo }[] = [...plan.projects.map((p, i) => ({ id: p.id, tile: looks(p, i) })), ...openProjects.value.map((p) => ({ id: p.row.id, tile: tileOf(p.row.id) }))];
    const moves = plan.projects.flatMap((p, i) => p.memories.map((m) => ({ ...m, p, i })));
    const nothing = n === 0 && plan.asks.length === 0;

    const Ask = (a: SetupAsk, i: number) => (
        <div key={`${a.kind}${a.name}`} class="ask">
            <div class="ask-text">
                <span class="mono sm strong block">{a.name}</span>
                <span class="sm muted">{a.text}</span>
            </div>
            <div class="pills" role="group" aria-label={`Where ${a.name} belongs`}>
                {targets.map((t) => {
                    const on = a.project === t.id;
                    return (
                        <button key={t.id} type="button" class={`pill-btn ${on ? 'on' : ''}`} aria-pressed={on ? 'true' : 'false'} style={on ? `border-color:${t.tile.color}` : ''} onClick={() => edit((x) => (x.asks[i].project = on ? '' : t.id))}>
                            {Tile(t.tile, 18)} {t.tile.name}
                        </button>
                    );
                })}
                {a.kind === 'agent' && some && (
                    <button type="button" class="pill-btn" onClick={() => {
                        const host = st.agents.find((x) => x.name === a.name)?.host ?? '';
                        newProject('', a.folder.split(/[\\/]/).filter(Boolean).pop() ?? '', a.folder, st.runners.find((r) => r.host === host)?.name ?? host);
                    }}>
                        {Icon('plus', 16)} A new one
                    </button>
                )}
            </div>
        </div>
    );

    return (
        <div class="stack">
            {Header(
                'Sort what is here into projects',
                nothing
                    ? 'Everything here has its project.'
                    : `crew looked at repositories, folders and memories${n > 0 ? ` and suggests ${plural(n, some ? 'more project' : 'project')}` : ''}. Nothing moves until you say so, and no session stops.`,
                <>
                    {To({ view: 'home', class: 'btn' }, nothing ? 'Back' : 'Later')}
                    {!nothing && <button class="btn primary" onClick={applySetup} disabled={setup.loading || (n === 0 && placed === 0)}>{setup.loading ? 'Sorting…' : go}</button>}
                </>,
            )}
            {n > 0 && <section class="projs" aria-label="Suggested projects">{plan.projects.map(ProjectCard)}</section>}
            {plan.asks.length > 0 &&
                Card(
                    { title: 'Where do these belong?', id: 'su-asks', right: <span class="sm muted">{left > 0 ? `${left} left to place` : 'All placed'}</span> },
                    <div>
                        {plan.asks.map(Ask)}
                        {targets.length === 0 && <div class="empty-row plain-empty">Make a project first: {To({ view: 'new' }, 'New project')}.</div>}
                    </div>,
                )}
            {(moves.length > 0 || plan.shared.length > 0) &&
                Card(
                    { title: 'Memories move like this', id: 'su-mem' },
                    <div class="table-scroll">
                        <table class="grid-table mem-moves">
                            <thead>
                                <tr><th scope="col">Today</th><th scope="col">Becomes</th><th scope="col">So that</th></tr>
                            </thead>
                            <tbody>
                                {moves.map((m) => (
                                    <tr key={m.from}>
                                        <th scope="row" class="mono">{m.from}</th>
                                        <td><span class="row-gap tight">{Tile(looks(m.p, m.i), 16)}<span class="mono sm">{m.p.name} / {m.to === 'crew' ? 'sessions' : m.to}</span></span></td>
                                        <td>{why(m.from, m.to, m.p.name, plan.projects.filter((x) => x.id !== m.p.id).map((x) => x.name))}</td>
                                    </tr>
                                ))}
                                {plan.shared.map((m) => (
                                    <tr key={m}>
                                        <th scope="row" class="mono">{m}</th>
                                        <td><span class="row-gap tight">{Tile(SHARED, 16)}<span class="mono sm">Shared / {m}</span></span></td>
                                        <td>{m === 'owner' ? 'every project still knows what is yours to decide' : 'every project’s cloud sessions still get it'}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>,
                )}
        </div>
    );
}
