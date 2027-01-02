// Home: what needs you in any project, then how each one is doing.

import { signal } from 'sigx';
import type { CrewEvent, Question } from '../api';
import { st, ui, now, go, openProjects, ackAlert, ackAll, other, answerQuestion, tellable, tellOn, setTell, cloudPages, copyOwnWord, gave, newProject, moveWho, activeAlerts, projectName, type View } from '../store';
import { needs, needsOf, tileOf, SHARED, activity, short, audience, peopleOf, cloudsOf, prNote, leadOf, runningOn, isUp, fits, type Need } from '../derive';
import { ago, dueSummary, gb } from '../util';
import { Icon, Card, Chip, Header, Tile, To } from '../ui';
import { Markdown } from '../markdown';
import { OverviewBody } from './overview';
import { AskTitle, AskText, AskBody, AskButtons } from './secrets';

// ---------- what needs you ----------

// Where an alert is fixed, from its key (see src/alerts.velt).
function alertTarget(key: string): { view: View; label: string; arg: string } | null {
    const [kind, rest = ''] = key.split(':');
    if (['mem', 'disk', 'cpu', 'runner', 'machines-full'].includes(kind)) return { view: 'fleet', label: 'See fleet', arg: 'machines' };
    if (['limit', 'usage', 'login', 'capacity'].includes(kind)) return { view: 'fleet', label: 'See fleet', arg: 'subs' };
    if (['update', 'update-lost'].includes(kind)) return { view: 'fleet', label: 'See updates', arg: 'updates' };
    if (['stuck', 'ended', 'waiting'].includes(kind)) return { view: 'sessions', label: 'Open', arg: rest };
    if (kind === 'coordinator') return { view: 'overview', label: 'Open', arg: '' };
    if (kind === 'spare' || kind === 'awake') return { view: 'sessions', label: 'See sessions', arg: '' };
    if (kind === 'orphans') return { view: 'sessions', label: 'See sessions', arg: '' };
    return null;
}

/** Plain choices go straight on the row; anything longer opens below it. */
const plain = (q: Question) => q.options.length > 0 && q.options.length <= 2 && q.options.every((o) => !o.description && o.label.length <= 24);

function questionTitle(q: Question): string {
    if (q.share) return `Wants one more session on ${q.share.runner}`;
    if (q.relay) return `Message from ${short(q.relay.from)} to ${projectName(q.relay.project)}`;
    return `${short(q.from)} asks`;
}

function questionText(q: Question): string {
    if (q.relay) return q.relay.text;
    if (q.share) return q.question.replace(/^May .*?\?\s*/, '');
    return q.question;
}

const timer = (q: Question) =>
    q.decideAt > 0 ? (q.decideAt > now.value ? `Decides itself in ${ago(now.value, q.decideAt)}.` : 'Deciding now.') : '';

const lastPart = (dir: string) => dir.split(/[\\/]/).filter(Boolean).pop() ?? '';

function NeedRow(n: Need, showProject: boolean) {
    const head = (title: any, text: any, extra?: any) => (
        <div class="need-body">
            <div class="need-title">
                <span class="strong">{title}</span>
                {Chip(n.tone, n.label)}
            </div>
            <div class="muted need-text">{text}</div>
            {extra}
        </div>
    );
    const side = (buttons: any) => (
        <>
            <span class="sm dim need-age" title={new Date(n.at).toLocaleString()}>{ago(n.at, now.value)}</span>
            <div class="need-acts">{buttons}</div>
        </>
    );
    const mark = (
        <span class="need-of">
            {Tile(n.tile)}
            <span class="sm strong ellipsis">{n.tile.name}</span>
        </span>
    );
    if (n.kind === 'question') {
        const q = n.q;
        const open = ui.answering === q.id;
        const easy = plain(q);
        return (
            <div key={n.key} class="need">
                {showProject && mark}
                {head(
                    questionTitle(q),
                    <>
                        {open || easy ? Markdown(questionText(q)) : <div class="clamp">{questionText(q)}</div>}
                        {timer(q) && <div class="warn sm">{timer(q)}</div>}
                        {q.escalatedBy && <div class="dim sm">{q.escalatedBy === 'crew' ? 'Its coordinator didn’t get to it.' : `Passed on by ${short(q.escalatedBy)}.`}</div>}
                    </>,
                    <>
                        {Tell(q)}
                        {open && Answers(q)}
                    </>,
                )}
                {side(
                    easy && !open ? (
                        <>
                            {q.options.map((o, i) => (
                                <button key={i} class={`btn ${i + 1 === q.recommended ? 'primary' : ''}`} disabled={other.busy === q.id} onClick={() => answerQuestion(q.id, i + 1)}>
                                    {o.label}
                                </button>
                            ))}
                            <button class="btn ghost" title="Answer in your own words" aria-expanded="false" onClick={() => { ui.answering = q.id; other.id = 0; other.text = ''; }}>
                                Other…
                            </button>
                        </>
                    ) : (
                        <button class={`btn ${open ? '' : 'primary'}`} aria-expanded={open ? 'true' : 'false'} onClick={() => { ui.answering = open ? 0 : q.id; other.id = 0; other.text = ''; }}>
                            {open ? 'Close' : 'Answer'}
                        </button>
                    ),
                )}
            </div>
        );
    }
    if (n.kind === 'secret') {
        return (
            <div key={n.key} class="need">
                {showProject && mark}
                {head(AskTitle(n.s), AskText(n.s), AskBody(n.s))}
                {side(AskButtons(n.s))}
            </div>
        );
    }
    if (n.kind === 'agent') {
        const repo = n.a.repo ?? '';
        const name = repo ? repo.split('/').pop() ?? '' : lastPart(n.dir);
        const all = openProjects.value;
        return (
            <div key={n.key} class="need">
                {mark}
                {head(
                    <span class="mono sm">{n.a.name}</span>,
                    <>has no project. {n.dir ? <>It works in <span class="mono sm">{n.dir}</span>, which no project owns. </> : null}It gets no messages and no memories until you place it.</>,
                )}
                {side(
                    <>
                        {name && (
                            <button class="btn" onClick={() => newProject(repo, name, n.dir, n.dir ? st.runners.find((r) => r.host === n.a.host)?.name ?? n.a.host : '')}>
                                Make {name} a project
                            </button>
                        )}
                        {all.length === 1 ? (
                            <button class="btn" onClick={() => moveWho(n.a.name, all[0].row.id)}>Use {all[0].row.name}</button>
                        ) : (
                            <select class="btn-select" aria-label={`Put ${n.a.name} in a project`} value="" onChange={(e: Event) => moveWho(n.a.name, (e.target as HTMLSelectElement).value)}>
                                <option value="">Put it in…</option>
                                {all.map((p) => <option key={p.row.id} value={p.row.id}>{p.row.name}</option>)}
                            </select>
                        )}
                    </>,
                )}
            </div>
        );
    }
    const a = n.alert;
    const t = alertTarget(a.key);
    if (a.key.startsWith('note:')) {
        return (
            <div key={n.key} class="need">
                {showProject && mark}
                {head(`${short(a.title.replace(/ writes$/, ''))} writes`, Markdown(a.text))}
                {side(<button class="btn ghost" onClick={() => ackAlert(a.id)} title="Read: takes it off the list">Got it</button>)}
            </div>
        );
    }
    return (
        <div key={n.key} class="need">
            {showProject && mark}
            {head(a.title, <>{a.text}{a.count > 1 ? <span class="dim"> Seen {a.count} times.</span> : null}</>)}
            {side(
                <>
                    {t && <button class="btn" onClick={() => go(t.view, t.arg, n.project ?? '')}>{t.label}</button>}
                    <button class="btn ghost" onClick={() => ackAlert(a.id)} title="Quiet until it resolves or gets worse">Got it</button>
                </>,
            )}
        </div>
    );
}

/** The sessions your answer can go to as well, straight from you. */
function Tell(q: Question) {
    const to = tellable(q);
    if (to.length === 0) return null;
    return (
        <fieldset class="tell">
            <legend class="sm muted">Your answer goes to {short(q.from)}. Give it straight to these too:</legend>
            {to.map((s) => (
                <label key={s.id} class="tell-row">
                    <input type="checkbox" checked={tellOn(q, s.agent)} onChange={(e: Event) => setTell(q, s.agent, (e.target as HTMLInputElement).checked)} />
                    <span>
                        <span class="strong">{s.id}</span> <span class="muted">{s.title}</span>
                        {q.forWhom?.includes(s.agent) && <span class="dim sm"> needs your own word</span>}
                    </span>
                </label>
            ))}
        </fieldset>
    );
}

/** A question's options with what each means, or an answer in your own words. */
function Answers(q: Question) {
    return (
        <div class="answers">
            <div class="q-options">
                {q.options.map((o, i) => (
                    <button key={i} class={`q-opt ${i + 1 === q.recommended ? 'rec' : ''}`} disabled={other.busy === q.id} onClick={() => answerQuestion(q.id, i + 1)}>
                        <span class="q-label">
                            {o.label}
                            {i + 1 === q.recommended && Chip('info', 'Recommended')}
                        </span>
                        {o.description && <span class="q-desc">{o.description}</span>}
                    </button>
                ))}
            </div>
            <form
                class="row-gap"
                onSubmit={(e: Event) => {
                    e.preventDefault();
                    if (other.text.trim()) answerQuestion(q.id, 0, other.text);
                }}
            >
                <label class="grow">
                    <span class="sr-only">Your answer to q{q.id}</span>
                    <input class="full" placeholder="Or answer in your own words" model={() => other.text} />
                </label>
                <button class="btn" type="submit" disabled={other.busy === q.id || !other.text.trim()}>Send</button>
            </form>
        </div>
    );
}

/** The way to a cloud session's own page, with your answer on the clipboard. */
function PageLinks(q: Question) {
    return cloudPages(q).map((c) => (
        <a key={c.id} class="btn sm" href={c.url} target="_blank" rel="noreferrer" onClick={() => copyOwnWord(q)}>
            Copy my answer and open {c.id} {Icon('external', 11)}
        </a>
    ));
}

/** After an answer to a cloud session: it has it, but may not take it as your approval. */
function SaidNote(mine: (q: Question) => boolean) {
    const q = st.questions.find((x) => x.id === gave.id && mine(x));
    if (!q || cloudPages(q).length === 0) return null;
    return (
        <div class="card-note own-word" role="status">
            <span>
                Your answer to {short(q.from)} is sent. If it asked for your permission, say it on its own page too: Claude Code doesn’t let a cloud session take a message from crew as your approval.
            </span>
            {PageLinks(q)}
            <button class="btn sm ghost" onClick={() => (gave.id = 0)}>Done</button>
            {gave.note && <span class="sm muted">{gave.note}</span>}
        </div>
    );
}

/** The list; `project` narrows it to one (its overview), null is every one (Home). */
export function NeedsCard(project: string | null) {
    const list = project === null ? needs.value : needsOf(project);
    const mine = (x: { project?: string }) => project === null || (x.project ?? '') === project;
    const lead = st.questions.filter((q) => q.status === 'open' && !!q.to && mine(q));
    const recent = st.questions.filter((q) => q.status !== 'open' && mine(q)).sort((a, b) => b.answeredAt - a.answeredAt).slice(0, 5);
    const known = project === null ? activeAlerts.value.filter((a) => a.acked) : [];
    const alerts = list.filter((n) => n.kind === 'alert').length;
    if (project !== null && list.length === 0 && !st.questions.some((q) => q.id === gave.id && mine(q) && cloudPages(q).length > 0)) return null;
    return Card(
        {
            title: 'Needs you', count: list.length || '', id: 'needs',
            right: project === null && alerts > 1 && <button class="btn sm ghost" onClick={ackAll} title="Every alert in the list, quiet until it resolves or gets worse">Got all {alerts} alerts</button>,
        },
        <div>
            {SaidNote(mine)}
            {list.map((n) => NeedRow(n, project === null && st.projects.length > 0))}
            {list.length === 0 && <div class="empty-row">{Icon('check')} {st.projects.length > 0 ? 'Nothing needs you in any project.' : 'Nothing needs you.'}</div>}
            {lead.length > 0 && (
                <div class="card-note">
                    With a coordinator first: {lead.map((q) => `${short(q.from)} asks ${short(q.to)}`).join(', ')}. They come here if it passes them on, or after 30 minutes.
                </div>
            )}
            {(recent.length > 0 || known.length > 0) && (
                <details class="q-recent">
                    <summary class="dim">
                        {[recent.length > 0 ? `Decided recently (${recent.length})` : '', known.length > 0 ? `Alerts you know of (${known.length})` : ''].filter(Boolean).join(', ')}
                    </summary>
                    {recent.map((q) => (
                        <div key={q.id} class="q-done">
                            <span class="dim">{short(q.from)}:</span> {q.status === 'withdrawn' ? <s>{q.question}</s> : q.question}
                            <div>
                                <b>{q.answer}</b> <span class="dim">{q.status === 'decided' ? 'decided itself' : `${q.status === 'withdrawn' ? 'withdrawn ' : ''}by ${short(q.answeredBy)}`}, {ago(q.answeredAt, now.value)} ago</span>
                                {PageLinks(q)}
                            </div>
                        </div>
                    ))}
                    {known.map((a) => (
                        <div key={a.id} class="q-done">
                            {a.title} <span class="dim">{ago(a.firstAt, now.value)}</span>
                            <div class="muted">{a.text}</div>
                        </div>
                    ))}
                </details>
            )}
        </div>,
    );
}

// ---------- the projects ----------

function ProjectCard(id: string) {
    const p = openProjects.value.find((x) => x.row.id === id)!.row;
    const t = tileOf(id);
    const people = peopleOf(id).filter((x) => x.kind !== 'cloud');
    const working = people.filter((x) => x.tone === 'ok').length;
    const clouds = cloudsOf(id);
    const pr = prNote(id);
    const lead = leadOf(id);
    const alone = people.length === 1 && people[0].kind === 'own';
    const note = people.length === 0 ? 'none' : alone ? 'in your own terminal' : [working > 0 ? `${working} working` : '', people.length - working > 0 ? `${people.length - working} idle` : ''].filter(Boolean).join(', ');
    const reviewing = clouds.filter((c) => /review/i.test(c.agent?.status ?? c.start?.title ?? '')).length;
    const Stat = (k: string, v: string | number, text: string, warn = false) => (
        <div key={k}>
            <dt>{k}</dt>
            <dd class={`stat-v ${warn ? 'warn' : ''}`}>{v}</dd>
            <dd class="xs muted">{text}</dd>
        </div>
    );
    return (
        <article key={id} class="card proj">
            {To(
                { view: 'overview', project: id, class: 'proj-head', title: `Open ${p.name}`, style: `border-top-color:${t.color}` },
                <>
                    {Tile(t, 32)}
                    <span class="grow">
                        <span class="proj-name">{p.name}</span>
                        <span class="mono xs dim block ellipsis">{p.repo || 'no repository'}{(p.repos?.length ?? 0) > 1 && <span class="dim"> +{(p.repos?.length ?? 1) - 1} more</span>}</span>
                    </span>
                    <span class="sm accent">Open</span>
                </>,
            )}
            <dl class="stats">
                {Stat('Sessions', people.length, note)}
                {Stat('Pull requests', pr.due > 0 ? pr.due : pr.open, pr.due > 0 ? pr.note : pr.open > 0 ? 'open, none due' : pr.note === '0 open' ? 'none open' : pr.note, pr.due > 0)}
                {Stat('Cloud', clouds.length, clouds.length === 0 ? 'none' : reviewing > 0 ? `${reviewing} reviewing` : `${clouds.filter((c) => c.agent).length} joined`)}
            </dl>
            <div class="proj-lead">
                <div class="row-gap wrap tight-gap">
                    <span class="sm strong">Coordinator</span>
                    {Chip(lead.tone, lead.status)}
                    <span class="mono xs dim">{lead.where}</span>
                </div>
                <div class="sm muted clamp">
                    {lead.status !== 'none' ? lead.text || 'It hasn’t said what it is doing.' : people.length === 0 ? 'Nobody works here right now.' : people.length === 1 ? 'One session works here alone.' : `${people.length} sessions work here without one.`}
                </div>
            </div>
        </article>
    );
}

// ---------- the machines, by project ----------

function MachineShares() {
    const up = st.runners.filter(isUp);
    if (up.length === 0) return null;
    return Card(
        { title: 'Who uses the shared machines', id: 'home-machines', right: To({ view: 'fleet', class: 'more' }, 'Change the shares') },
        <div class="bars">
            {up.map((r) => {
                const parts = [...openProjects.value.map((p) => ({ id: p.row.id, tile: tileOf(p.row.id), n: runningOn(p.row.id, r.name) })), { id: '', tile: tileOf(''), n: runningOn('', r.name) }].filter((x) => x.n > 0);
                const n = parts.reduce((a, x) => a + x.n, 0);
                const m = r.machine;
                const most = fits(r);
                const room = !m ? 'It hasn’t reported yet' : m.room === 0 ? (m.maxSessions > 0 ? `Full at ${most} session${most === 1 ? '' : 's'}` : 'Full') : m.room > 0 ? `Room for about ${m.room} more` : 'Running';
                const says = [room, m && m.cpu >= 0 ? `CPU ${Math.round(m.cpu * 100)}%` : '', m && m.memTotal > 0 ? `${gb(m.memAvail).replace('.0G', '')} of ${gb(m.memTotal).replace('.0G', '')} GB memory free` : ''].filter(Boolean);
                return (
                    <div key={r.name} class="bar-row">
                        <span class="mono sm bar-name ellipsis">{r.name}</span>
                        <span class="bar" role="img" aria-label={n === 0 ? 'no sessions' : parts.map((x) => `${x.n} ${x.tile.name} session${x.n === 1 ? '' : 's'}`).join(', ')}>
                            {n === 0 && <span class="bar-none">no sessions</span>}
                            {parts.map((x) => (
                                <span key={x.id} class="bar-part" style={`flex:${x.n} 1 0;background:${x.tile.color}`} title={`${x.tile.name}: ${x.n}`}>
                                    {x.n}
                                </span>
                            ))}
                        </span>
                        <span class="sm muted bar-note">{says[0]}{says.length > 1 ? `. ${says.slice(1).join(', ')}` : ''}</span>
                    </div>
                );
            })}
        </div>,
    );
}

// ---------- the latest ----------

const firstLine = (x: string) => x.split('\n').find((l) => l.trim() !== '') ?? '';

/** An event as "who" and what they did or said. */
export function eventLine(e: CrewEvent): { who: string; text: string; view?: View; arg?: string } {
    const text = firstLine(e.text);
    if (e.kind === 'gh') {
        const due = dueSummary(e.text);
        return { who: 'GitHub', text: due ?? text, view: due ? 'prs' : undefined };
    }
    if (e.kind === 'msg') return { who: short(e.from), text: text.replace(/^\[from [^\]]*\]\s*/, ''), view: 'messages' };
    if (e.kind === 'handoff') return { who: short(e.from), text: text.replace(`${e.from} handed`, 'Handed').replace(/ to (\S+) \(/, (_, a) => ` to ${short(a)} (`), view: 'messages' };
    if (e.kind.startsWith('task.')) {
        const what: Record<string, string> = { new: 'New task', claimed: 'Took', note: 'Note on', done: 'Finished', failed: 'Gave up on', cancelled: 'Cancelled', released: 'Handed back' };
        return { who: short(e.from), text: `${what[e.kind.slice(5)] ?? e.kind.slice(5)} #${e.task}${text ? `: ${text}` : ''}`, view: 'tasks', arg: String(e.task) };
    }
    if (e.kind.startsWith('session')) {
        const id = /\bs\d+\b/.exec(e.text)?.[0] ?? '';
        const says = e.kind === 'session.idle' ? text.replace(/^s\d+ waits for input \([^)]*\): /, '') : text;
        return { who: short(e.from), text: says, view: id ? 'sessions' : undefined, arg: id };
    }
    return { who: short(e.from), text };
}

// Unfolded: the last 60 events of every kind, as the activity feed had them.
const feed = signal({ all: false });

function Latest() {
    const list = activity(feed.all ? 60 : 14, feed.all);
    const some = st.projects.length > 0;
    return Card(
        {
            title: some ? 'Latest from every project' : 'Latest',
            id: 'home-latest',
            right: (
                <button class="more linkish" aria-pressed={feed.all ? 'true' : 'false'} title={feed.all ? 'Back to what is worth telling' : 'The last 60 events: joins, runners, GitHub and the crew’s own notes too'} onClick={() => (feed.all = !feed.all)}>
                    {feed.all ? 'Less' : 'Everything'}
                </button>
            ),
        },
        list.length === 0 ? (
            <div class="empty-row">Nothing yet.</div>
        ) : (
            <ol class="latest">
                {list.map((e) => {
                    const l = eventLine(e);
                    const t = e.project ? tileOf(e.project) : SHARED;
                    return (
                        <li key={e.seq} class="line">
                            <span class="xs dim line-age" title={new Date(e.at).toLocaleString()}>{ago(e.at, now.value)}</span>
                            {some && <span class="line-of">{Tile(t, 18)}<span class="sm ellipsis">{t.name}</span></span>}
                            <span class="mono xs strong ellipsis line-who" title={e.from}>{l.who}</span>
                            <span class="sm grow line-text">
                                {l.view ? To({ view: l.view, arg: l.arg, project: e.project ?? '', class: 'plain' }, l.text) : l.text}
                                {e.kind === 'msg' && e.to && e.to !== 'coordinator' && <span class="dim"> to {audience(e.to, e.project)}</span>}
                            </span>
                        </li>
                    );
                })}
            </ol>
        ),
    );
}

export function Home() {
    const some = st.projects.length > 0;
    const archived = st.projects.filter((p) => p.row.archived);
    return (
        <div class="stack">
            {Header(
                'Home',
                some ? 'What needs you in any project, then how each one is doing.' : 'What needs you right now, then how the crew is doing.',
                <button class="btn" onClick={() => newProject()}>{Icon('plus', 16)} New project</button>,
            )}
            {NeedsCard(null)}
            {some ? (
                <>
                    <section class="projs" aria-label="Projects">
                        {openProjects.value.map((p) => ProjectCard(p.row.id))}
                    </section>
                    {MachineShares()}
                </>
            ) : (
                OverviewBody('')
            )}
            {Latest()}
            {archived.length > 0 && (
                <div class="sm dim">
                    Archived: {archived.map((p, i) => <span key={p.row.id}>{i > 0 ? ', ' : ''}{To({ view: 'overview', project: p.row.id }, p.row.name)}</span>)}
                </div>
            )}
        </div>
    );
}
