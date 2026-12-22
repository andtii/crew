// A project's tasks: what is open, what someone works on, what is finished; beside them the form
// for a new one, or the task that is picked.

import { modelLabel, taskFor, inReview, type Task } from '../api';
import { reposOf, shortRepo, ghRefs, st, ui, form, now, go, act, post, refresh, coordinatorOf, cloudForTask, modelChoices, tasks, label, projectOf, startForTask, NEW_SESSION } from '../store';
import { reachOf, short, tileOf } from '../derive';
import { ago, osLabel } from '../util';
import { Icon, Ref, Header, ProjectField, Tile, Chip, LinkChip } from '../ui';

const STATUS_TEXT: Record<Task['status'], string> = {
    open: 'Open',
    claimed: 'In progress',
    done: 'Done',
    failed: 'Failed',
    cancelled: 'Cancelled',
};

/** One line about a task: who it is for or who has it, what it needs, how long it waits. */
function metaOf(t: Task): string {
    const at = now.value;
    const needs = [t.os ? osLabel(t.os) : '', ...t.tags].filter(Boolean);
    const by = short(t.from);
    const on = t.model ? `, on ${modelLabel(t.model)}` : '';
    const notes = t.notes.length > 0 ? ` ${t.notes.length} note${t.notes.length === 1 ? '' : 's'}.` : '';
    if (t.status === 'open') {
        const who = t.to === 'coordinator' ? 'For the coordinator to hand on' : t.to === 'operator' ? 'For you' : t.to ? `For ${short(t.to)}` : 'For whoever takes it first';
        return `${who}${needs.length > 0 ? `, needs ${needs.join(', ')}` : ''}${on}. ${by.charAt(0).toUpperCase()}${by.slice(1)} posted it ${ago(t.created, at)} ago.${notes}`;
    }
    const last = t.notes[t.notes.length - 1];
    if (t.status === 'claimed' && t.phase) return [t.session, (t.doing ?? '').replace(/\.$/, '') || (t.phase === 'stopped' ? 'it no longer runs' : ''), `${ago(t.created, at)} since it started`].filter(Boolean).join('. ');
    if (t.status === 'claimed') return `${short(t.claimedBy)} has it, from ${short(t.from)}, ${ago(t.updated, at)} ago${last ? `. ${last.text.split('\n')[0]}` : ''}`;
    return `${t.claimedBy ? `${short(t.claimedBy)}, ` : ''}${ago(t.updated, at)} ago${t.result ? `. ${t.result.split('\n')[0]}` : ''}`;
}

export function Tasks() {
    const p = projectOf(ui.project);
    const name = p?.name ?? '';
    const f = ui.filter;
    // Whoever posted, took or was sent one of these tasks: the board narrows to one of them.
    const who = [...new Set(tasks.value.flatMap((t) => [t.from, t.claimedBy, t.to]).filter((x): x is string => !!x && x !== 'coordinator' && x !== 'operator'))].sort();
    const visible = f ? tasks.value.filter((t) => t.claimedBy === f || t.from === f || t.to === f) : tasks.value;
    const open = visible.filter((t) => t.status === 'open').sort((a, b) => a.created - b.created);
    const taken = visible.filter((t) => t.status === 'claimed').sort((a, b) => b.updated - a.updated);
    // A pull request in review moves its task here by itself; changes asked move it back.
    const review = taken.filter((t) => (t.linkRows ?? []).some(inReview));
    const waiting = taken.filter((t) => !review.includes(t) && (t.phase === 'check' || t.phase === 'stopped'));
    const claimed = taken.filter((t) => !review.includes(t) && !waiting.includes(t));
    const over = visible.filter((t) => t.status !== 'open' && t.status !== 'claimed').sort((a, b) => b.updated - a.updated).slice(0, 40);
    const sel = st.tasks.find((t) => t.id === ui.task) ?? null;
    const pick = (t: Task) => (ui.task === t.id ? go('tasks') : go('tasks', String(t.id)));
    const Row = (t: Task) => (
        <div key={t.id} class={`task ${ui.task === t.id ? 'sel' : ''}`}>
            <button class="task-open" aria-pressed={ui.task === t.id ? 'true' : 'false'} onClick={() => pick(t)}>
                <span class="mono sm dim nowrap">T-{t.id}</span>
                <span class="grow">
                    <span class="strong block">{t.title}</span>
                    <span class="sm muted clamp">{label(t) ? `${label(t)}. ` : ''}{metaOf(t)}</span>
                    {(t.linkRows ?? []).length > 0 && <span class="task-links">{(t.linkRows ?? []).slice(0, 4).map((l) => LinkChip(l, false))}</span>}
                </span>
                {t.repo && <span class="tag" title={t.repo}>{shortRepo(t.repo)}</span>}
                {t.phase === 'check' && Chip('warn', 'check result')}
                {t.phase === 'stopped' && Chip('bad', 'stopped')}
                {t.status === 'failed' && Chip('bad', 'gave up')}
                {t.status === 'cancelled' && Chip('off', 'cancelled')}
                {t.status === 'done' && Chip('ok', 'done')}
            </button>
            {t.status === 'open' && (
                <button class="btn" title={`Its brief${t.model ? `, on ${modelLabel(t.model)}` : ''}; the task is assigned to it`} onClick={() => confirm(`Start a session for T-${t.id}${t.model ? ` on ${modelLabel(t.model)}` : ''}?`) && startForTask(t)}>
                    Start a session for it
                </button>
            )}
        </div>
    );
    return (
        <div class="stack">
            {Header(
                name ? `${name} tasks` : 'Tasks',
                name ? `Only ${name}’s sessions see these and can take them.` : 'Post work for the crew. A session that matches takes it.',
                <>
                    {f ? (
                        <span class="filter-chip">
                            {short(f)}
                            <button class="icon-btn sm" aria-label="Show everyone's tasks" onClick={() => (ui.filter = '')}>{Icon('x', 14)}</button>
                        </span>
                    ) : (
                        who.length > 1 && (
                            <label>
                                <span class="sr-only">Whose tasks</span>
                                <select class="btn-select" model={() => ui.filter}>
                                    <option value="">Everyone’s tasks</option>
                                    {who.map((a) => <option key={a} value={a}>{short(a)}</option>)}
                                </select>
                            </label>
                        )
                    )}
                    <button class="btn primary narrow-only" onClick={() => { ui.task = 0; ui.compose = true; }}>{Icon('plus', 16)} New task</button>
                </>,
                p ? { of: tileOf(p.id) } : undefined,
            )}
            <div class={`split tasks-split ${sel ? 'has-sel' : ''} ${ui.compose ? 'composing' : ''}`}>
                <div class="main-pane stack board">
                    <section class="card" aria-labelledby="t-open">
                        <div class="card-head"><h2 id="t-open">Open <span class="count">{open.length}</span></h2></div>
                        {open.length === 0 && <div class="empty-row plain-empty">No open tasks{name ? ` in ${name}` : ''}.</div>}
                        {open.map(Row)}
                    </section>
                    {review.length > 0 && (
                        <section class="card" aria-labelledby="t-review">
                            <div class="card-head">
                                <h2 id="t-review">In review <span class="count">{review.length}</span></h2>
                                <span class="sm dim">Its pull request is open. Merged, the task is done.</span>
                            </div>
                            {review.map(Row)}
                        </section>
                    )}
                    {claimed.length > 0 && (
                        <section class="card" aria-labelledby="t-claimed">
                            <div class="card-head"><h2 id="t-claimed">In progress <span class="count">{claimed.length}</span></h2></div>
                            {claimed.map(Row)}
                        </section>
                    )}
                    {waiting.length > 0 && (
                        <section class="card" aria-labelledby="t-waiting">
                            <div class="card-head"><h2 id="t-waiting">Waiting for a check <span class="count">{waiting.length}</span></h2></div>
                            {waiting.map(Row)}
                        </section>
                    )}
                    {over.length > 0 && (
                        <details class="card fold">
                            <summary class="card-head"><h2>Finished <span class="count">{over.length}</span></h2></summary>
                            {over.map(Row)}
                        </details>
                    )}
                </div>
                <aside class="card side-pane">{sel ? TaskDetail(sel) : NewTask()}</aside>
            </div>
        </div>
    );
}

function NewTask() {
    const project = ui.project || form.project;
    const p = projectOf(project);
    const name = p?.name ?? '';
    const choose = st.projects.length > 0 && !project;
    const lead = coordinatorOf(project);
    const people = reachOf(project);
    const tags = form.tags.split(',').map((t) => t.trim()).filter(Boolean);
    const open = form.to === '' || form.to === NEW_SESSION;
    const matching = people.filter((a) => (!form.os || a.os === form.os) && tags.every((t) => a.tags.includes(t)));
    const says = choose
        ? 'Choose the project it is for.'
        : form.to === 'coordinator'
        ? lead ? `${lead.id} hands it on: to a session that runs, or a new one on the right machine.` : 'No coordinator runs: it waits in Open for the next one.'
        : form.to === NEW_SESSION
        ? 'A session starts for it on a machine and subscription with room.'
        : form.to === ''
        ? matching.length === 0 ? 'Nobody matches right now; it waits until someone does.' : `${matching.length} can take it: ${matching.slice(0, 3).map((a) => short(a.name)).join(', ')}${matching.length > 3 ? '…' : ''}.`
        : '';
    return (
        <form onSubmit={post} aria-labelledby="t-new">
            <div class="card-head">
                <button type="button" class="btn sm back" onClick={() => (ui.compose = false)} aria-label="All tasks">←</button>
                <h2 id="t-new">New task{name ? ` in ${name}` : ''}</h2>
                {p && Tile(tileOf(p.id))}
            </div>
            <div class="box form">
                {ProjectField(() => form.project)}
                <label class="field">
                    What should be done
                    <input placeholder="A short title" model={() => form.title} />
                </label>
                <label class="field">
                    Brief
                    <textarea rows={6} placeholder={`The goal, what is ruled out, and when it counts as done.${name ? ` The session also gets ${name}’s memories.` : ''}`} model={() => form.body} />
                </label>
                <label class="field">
                    Who
                    <select model={() => form.to}>
                        <option value="coordinator">The coordinator decides{lead ? ` (${lead.id})` : ''}</option>
                        <option value="">Whoever {name ? 'in this project ' : ''}takes it first</option>
                        <option value={NEW_SESSION}>A new session</option>
                        {people.filter((a) => a.name !== lead?.agent).map((a) => <option key={a.name} value={a.name}>{short(a.name)}</option>)}
                    </select>
                </label>
                <label class="field">
                    Issues and pull requests
                    <input class="mono" placeholder="#12, router#4 (numbers in the brief link by themselves)" model={() => form.links} />
                </label>
                {reposOf(ui.project || form.project).length > 1 && (
                    <label class="field">
                        Repository
                        <select model={() => form.repo}>
                            <option value="">Not one in particular</option>
                            {reposOf(ui.project || form.project).map((r) => <option key={r.repo} value={r.repo}>{shortRepo(r.repo)}</option>)}
                        </select>
                    </label>
                )}
                <details class="extra">
                    <summary class="sm muted">Model{open ? ', machine' : ''}{form.to === '' ? ' and tags' : ''}</summary>
                    <div class="fields">
                        <label class="field">
                            Model
                            <select model={() => form.model}>
                                {modelChoices().map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                            </select>
                        </label>
                        {open && (
                            <label class="field">
                                Machine
                                <select model={() => form.os}>
                                    <option value="">Any</option>
                                    <option value="darwin">A Mac</option>
                                    <option value="linux">Linux</option>
                                    <option value="win32">Windows</option>
                                </select>
                            </label>
                        )}
                        {form.to === '' && (
                            <label class="field">
                                Tags
                                <input placeholder="comma separated" model={() => form.tags} />
                            </label>
                        )}
                    </div>
                </details>
                {says && <p class="dim sm">{says}</p>}
                <div class="row-gap wrap">
                    <button class="btn primary" type="submit" disabled={!form.title.trim() || choose}>Post{name ? ` in ${name}` : ' it'}</button>
                    {ui.project && st.projects.length > 1 && <span class="sm dim hide-sm">Another project? Switch in the sidebar.</span>}
                </div>
            </div>
        </form>
    );
}

function TaskDetail(t: Task) {
    const live = t.status === 'open' || t.status === 'claimed';
    const links = t.linkRows ?? [];
    // Numbers its session mentions that aren't linked: shown as before, with their last GitHub line.
    const refs = ghRefs(t.project ?? '', t.doing).filter((r) => !links.some((l) => l.number === r.n && (!r.repo || l.repo === r.repo.toLowerCase())));
    return (
        <div class="pane-body">
            <div class="row-gap">
                <span class={`chip lg t-chip-${t.status}`}>{STATUS_TEXT[t.status]}</span>
                <span class="dim sm grow" title={new Date(t.updated).toLocaleString()}>
                    updated {ago(t.updated, now.value)} ago
                </span>
                <button class="icon-btn" aria-label="Close" onClick={() => { ui.compose = false; go('tasks'); }}>
                    {Icon('x', 16)}
                </button>
            </div>
            <h2 class="detail-title">
                <span class="dim">T-{t.id}</span> {t.title}
            </h2>
            <dl class="kv">
                <dt>Posted by</dt>
                <dd class="mono">{short(t.from)}</dd>
                {t.claimedBy && <dt>Taken by</dt>}
                {t.claimedBy && <dd class="mono">{short(t.claimedBy)}</dd>}
                {t.to && <dt>For</dt>}
                {t.to && <dd class="mono">{t.to === 'coordinator' ? taskFor(t.to) : short(t.to)}</dd>}
                {t.repo && <dt>Repository</dt>}
                {t.repo && <dd class="mono">{t.repo}</dd>}
                {t.model && <dt>Model</dt>}
                {t.model && <dd>{modelLabel(t.model)}</dd>}
                {t.os && <dt>OS</dt>}
                {t.os && <dd>{osLabel(t.os)}</dd>}
                {t.tags.length > 0 && <dt>Tags</dt>}
                {t.tags.length > 0 && <dd>{t.tags.join(', ')}</dd>}
                <dt>Created</dt>
                <dd title={new Date(t.created).toLocaleString()}>{ago(t.created, now.value)} ago</dd>
            </dl>
            {t.session && (
                <div class="row-gap wrap">
                    <button class="btn sm" onClick={() => go('sessions', t.session)}>Open {t.session}</button>
                    {t.phase === 'check' && <span class="sm muted">It finished its turn. Stopping it closes the task as done.</span>}
                    {t.phase === 'stopped' && <span class="sm muted">It no longer runs. A message to it starts it again.</span>}
                </div>
            )}
            {t.doing && (
                <div>
                    <h3 class="subhead">{t.phase === 'check' ? 'It said last' : t.phase === 'stopped' ? 'Why it stopped' : 'It says'}</h3>
                    <div>{t.doing}</div>
                </div>
            )}
            {refs.length > 0 && <div class="refs">{refs.map(Ref)}</div>}
            <div>
                <h3 class="subhead">Issues and pull requests{links.length > 0 && <span class="count"> {links.length}</span>}</h3>
                {links.length === 0 && <p class="sm dim">None yet. A pull request that says T-{t.id}, or comes from its session’s branch, links by itself.</p>}
                {links.length > 0 && (
                    <ul class="links-list">
                        {links.map((l) => (
                            <li key={l.ref}>
                                {LinkChip(l)}
                                <span class="sm grow">
                                    {l.title}
                                    {l.how && <span class="dim"> {l.title ? '· ' : ''}{l.how.replace(/\boperator$/, 'you')}</span>}
                                </span>
                                <button class="icon-btn sm" aria-label={`Unlink ${l.ref}`} title="Unlink it" onClick={() => act('unlink', { id: t.id, text: l.ref }).then(refresh)}>{Icon('x', 14)}</button>
                            </li>
                        ))}
                    </ul>
                )}
                <form
                    class="link-add"
                    onSubmit={async (e: Event) => {
                        e.preventDefault();
                        const input = (e.target as HTMLFormElement).elements.namedItem('ref') as HTMLInputElement;
                        if (input.value.trim() && (await act('link', { id: t.id, text: input.value.trim() }))) {
                            input.value = '';
                            await refresh();
                        }
                    }}
                >
                    <label class="grow">
                        <span class="sr-only">Link an issue or pull request to T-{t.id}</span>
                        <input name="ref" class="mono" placeholder="#12, router#12 or a GitHub address" />
                    </label>
                    <button class="btn" type="submit">Link it</button>
                </form>
            </div>
            {t.body && (
                <div>
                    <h3 class="subhead">Brief</h3>
                    <pre class="body">{t.body}</pre>
                </div>
            )}
            {t.notes.length > 0 && (
                <div>
                    <h3 class="subhead">Notes</h3>
                    <ul class="notes">
                        {t.notes.map((n, i) => (
                            <li key={i}>
                                <span class="mono strong">{short(n.by)}</span> <span class="dim">{ago(n.at, now.value)} ago</span>
                                <div>{n.text}</div>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            {t.result != null && (
                <div>
                    <h3 class="subhead">Result</h3>
                    <pre class={`body r-${t.status}`}>{t.result || '(no result text)'}</pre>
                </div>
            )}
            {live && (
                <div class="controls">
                    <label class="field grow">
                        Assign to
                        <select onChange={(e: Event) => act('assign', { id: t.id, to: (e.target as HTMLSelectElement).value })}>
                            <option value="coordinator" selected={t.to === 'coordinator'}>
                                The coordinator decides
                            </option>
                            <option value="" selected={t.to == null}>
                                Anyone matching
                            </option>
                            {reachOf(t.project ?? '').map((a) => (
                                <option key={a.name} value={a.name} selected={t.to === a.name}>
                                    {short(a.name)}
                                </option>
                            ))}
                        </select>
                    </label>
                </div>
            )}
            {t.status === 'open' && (
                <div class="controls">
                    <button
                        class="btn"
                        title="Start a new session for it now: its brief, its model, the task assigned to it"
                        onClick={() => confirm(`Start a session for T-${t.id}${t.model ? ` on ${modelLabel(t.model)}` : ''}?`) && startForTask(t)}
                    >
                        Start a session for it
                    </button>
                    <button
                        class="btn"
                        title="Start a Claude Code cloud session for it: a runner with a profile starts it; it joins the crew and takes the task"
                        onClick={() => confirm(`Start a cloud session for T-${t.id}${t.model ? ` on ${modelLabel(t.model)}` : ''}?`) && cloudForTask(t.id)}
                    >
                        …in the cloud
                    </button>
                </div>
            )}
            {live && (
                <div class="controls">
                    {t.status === 'claimed' && (
                        <button class="btn" onClick={() => act('unclaim', { id: t.id, text: 'handed back by operator' })}>
                            Hand back
                        </button>
                    )}
                    <button
                        class="btn"
                        onClick={() => {
                            const text = prompt('Note to the task');
                            if (text) act('note', { id: t.id, text });
                        }}
                    >
                        Add note
                    </button>
                    <button class="btn danger push" onClick={() => confirm(`Cancel T-${t.id}?`) && act('cancel', { id: t.id, text: 'cancelled by operator' })}>
                        Cancel task
                    </button>
                </div>
            )}
        </div>
    );
}
