// The task board: open, in progress, finished; the side panel posts a task or shows one.

import { MODEL_CHOICES, modelLabel, taskFor, type Task } from '../api';
import { st, ui, form, now, agents, act, post, refresh, coordinator, cloudForTask, modelChoices } from '../store';
import { ago, osLabel, refsIn } from '../util';
import { Icon, Ref, Header } from '../ui';

const STATUS_TEXT: Record<Task['status'], string> = {
    open: 'Open',
    claimed: 'In progress',
    done: 'Done',
    failed: 'Failed',
    cancelled: 'Cancelled',
};

export function Tasks() {
    const f = ui.filter;
    const visible = f ? st.tasks.filter((t) => t.claimedBy === f || t.from === f || t.to === f) : st.tasks;
    const finished = visible
        .filter((t) => t.status === 'done' || t.status === 'failed' || t.status === 'cancelled')
        .sort((a, b) => b.updated - a.updated)
        .slice(0, 30);
    const cols = [
        { key: 'open', title: 'Open', tasks: visible.filter((t) => t.status === 'open'), empty: 'No open tasks.' },
        { key: 'claimed', title: 'In progress', tasks: visible.filter((t) => t.status === 'claimed'), empty: 'Nothing being worked on.' },
        { key: 'finished', title: 'Finished', tasks: finished, empty: 'Nothing finished yet.' },
    ];
    const sel = st.tasks.find((t) => t.id === ui.task) ?? null;

    return (
        <div class="stack">
            {Header(
                'Tasks',
                'Post work for the crew. Any agent that matches picks it up.',
                <div class="row-gap wrap">
                    {f ? (
                        <span class="filter-chip">
                            Agent: {f}
                            <button class="icon-btn sm" aria-label="Show every agent's tasks" onClick={() => (ui.filter = '')}>
                                {Icon('x', 14)}
                            </button>
                        </span>
                    ) : (
                        <label>
                            <span class="sr-only">Agent</span>
                            <select class="sel" model={() => ui.filter}>
                                <option value="">All agents</option>
                                {agents.value.map((a) => (
                                    <option key={a.name} value={a.name}>
                                        {a.name}
                                    </option>
                                ))}
                            </select>
                        </label>
                    )}
                    <button class="btn primary" onClick={() => { ui.task = 0; ui.compose = true; }}>
                        {Icon('plus', 16)} New task
                    </button>
                </div>,
            )}

            <div class={`split tasks-split ${sel ? 'has-sel' : ''} ${ui.compose ? 'composing' : ''}`}>
                <div class="board">
                    {cols.map((c) => (
                        <section key={c.key} class="col" aria-labelledby={`col-${c.key}`}>
                            <h2 id={`col-${c.key}`} class="col-head">
                                <span class={`dot col-${c.key}`} />
                                {c.title} <span class="count">{c.tasks.length}</span>
                            </h2>
                            {c.tasks.length === 0 && (
                                <div class="col-empty">
                                    {c.empty}
                                    {c.key === 'open' && (
                                        <button class="btn sm" onClick={() => { ui.task = 0; ui.compose = true; }}>
                                            Post one
                                        </button>
                                    )}
                                </div>
                            )}
                            {c.tasks.map((t) => (
                                <button key={t.id} class={`tcard t-${t.status} ${ui.task === t.id ? 'sel' : ''}`} onClick={() => (ui.task = ui.task === t.id ? 0 : t.id)}>
                                    <span class="tcard-title">
                                        <span class="dim">#{t.id}</span> {t.title}
                                    </span>
                                    <span class="tcard-meta">
                                        <span class="mono">{t.from}</span>
                                        {t.claimedBy && (
                                            <span class="row-gap tight">
                                                {Icon('arrow', 12)}
                                                <span class="mono">{t.claimedBy}</span>
                                            </span>
                                        )}
                                        {t.to && !t.claimedBy && <span>for {taskFor(t.to)}</span>}
                                    </span>
                                    <span class="tcard-meta">
                                        {t.status === 'failed' && <span class="chip st-failed">failed</span>}
                                        {t.status === 'cancelled' && <span class="chip">cancelled</span>}
                                        {t.os && <span class="tag">{osLabel(t.os)}</span>}
                                        {t.model && <span class="tag">{modelLabel(t.model)}</span>}
                                        {t.tags.map((g) => (
                                            <span key={g} class="tag">
                                                {g}
                                            </span>
                                        ))}
                                        {t.notes.length > 0 && <span>{t.notes.length} notes</span>}
                                        <span class="push">{ago(t.updated, now.value)} ago</span>
                                    </span>
                                </button>
                            ))}
                        </section>
                    ))}
                </div>

                {/* Only when there is something to show: a task, or the form you asked for. */}
                {(sel || ui.compose) && <aside class="card side-pane">{sel ? TaskDetail(sel) : NewTask()}</aside>}
            </div>
        </div>
    );
}

function NewTask() {
    const os = form.os;
    const tags = form.tags.split(',').map((t) => t.trim()).filter(Boolean);
    const matching = agents.value.filter(
        (a) => (!form.to || a.name === form.to) && (!os || a.os === os) && tags.every((t) => a.tags.includes(t)),
    );
    return (
        <form class="pane-body form" onSubmit={post}>
            <button type="button" class="btn sm back" onClick={() => (ui.compose = false)}>
                ← Board
            </button>
            <h2>New task</h2>
            <label class="field">
                Title
                <input placeholder="e.g. Fix #2041 on Windows" model={() => form.title} autofocus />
            </label>
            <label class="field">
                Brief
                <textarea rows={6} placeholder="Goal, what's ruled out, files to look at, and when it counts as done." model={() => form.body} />
            </label>
            <fieldset class="fields">
                <legend>Who takes it</legend>
                <label class="field">
                    Agent
                    <select model={() => form.to}>
                        <option value="coordinator">The coordinator decides</option>
                        <option value="">Anyone matching (first to claim it)</option>
                        {agents.value.map((a) => (
                            <option key={a.name} value={a.name}>
                                {a.name}
                            </option>
                        ))}
                    </select>
                </label>
                <label class="field">
                    OS
                    <select model={() => form.os}>
                        <option value="">Any OS</option>
                        <option value="darwin">macOS</option>
                        <option value="linux">Linux</option>
                        <option value="win32">Windows</option>
                    </select>
                </label>
            </fieldset>
            {form.to !== 'coordinator' && (
                <label class="field">
                    Tags
                    <input placeholder="comma separated, e.g. cloud, linux" model={() => form.tags} />
                </label>
            )}
            <label class="field">
                Model
                <select model={() => form.model}>
                    {modelChoices().map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
            </label>
            <p class="dim sm">
                {form.to === 'coordinator'
                    ? coordinator.value
                        ? `${coordinator.value.agent} gets it and hands it on: to a running session, or a new one on the right machine and model.`
                        : 'No coordinator is running: it waits in Open for the next one.'
                    : matching.length === 0
                    ? 'No agent matches right now; it waits until one joins.'
                    : `Matches ${matching.length} agent${matching.length === 1 ? '' : 's'}: ${matching.slice(0, 4).map((a) => a.name).join(', ')}${matching.length > 4 ? '…' : ''}`}
            </p>
            <div class="row-gap">
                <button class="btn primary grow" type="submit">
                    Post task
                </button>
                <button class="btn ghost" type="button" onClick={() => (ui.compose = false)}>
                    Cancel
                </button>
            </div>
        </form>
    );
}

function TaskDetail(t: Task) {
    const live = t.status === 'open' || t.status === 'claimed';
    const refs = refsIn(t.title, t.body);
    return (
        <div class="pane-body">
            <div class="row-gap">
                <span class={`chip lg t-chip-${t.status}`}>{STATUS_TEXT[t.status]}</span>
                <span class="dim sm grow" title={new Date(t.updated).toLocaleString()}>
                    updated {ago(t.updated, now.value)} ago
                </span>
                <button class="icon-btn" aria-label="Close" onClick={() => { ui.task = 0; ui.compose = false; }}>
                    {Icon('x', 16)}
                </button>
            </div>
            <h2 class="detail-title">
                <span class="dim">#{t.id}</span> {t.title}
            </h2>
            <dl class="kv">
                <dt>Posted by</dt>
                <dd class="mono">{t.from}</dd>
                {t.claimedBy && <dt>Taken by</dt>}
                {t.claimedBy && <dd class="mono">{t.claimedBy}</dd>}
                {t.to && <dt>For</dt>}
                {t.to && <dd class="mono">{taskFor(t.to)}</dd>}
                {t.model && <dt>Model</dt>}
                {t.model && <dd>{modelLabel(t.model)}</dd>}
                {t.os && <dt>OS</dt>}
                {t.os && <dd>{osLabel(t.os)}</dd>}
                {t.tags.length > 0 && <dt>Tags</dt>}
                {t.tags.length > 0 && <dd>{t.tags.join(', ')}</dd>}
                <dt>Created</dt>
                <dd title={new Date(t.created).toLocaleString()}>{ago(t.created, now.value)} ago</dd>
            </dl>
            {refs.length > 0 && <div class="refs">{refs.map(Ref)}</div>}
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
                                <span class="mono strong">{n.by}</span> <span class="dim">{ago(n.at, now.value)} ago</span>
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
                            {agents.value.map((a) => (
                                <option key={a.name} value={a.name} selected={t.to === a.name}>
                                    {a.name}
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
                        onClick={() => confirm(`Start a session for #${t.id}${t.model ? ` on ${modelLabel(t.model)}` : ''}?`) && act('spawn', { task: t.id, profile: 'any', ...(t.os ? { os: t.os } : {}) }).then(refresh)}
                    >
                        Start a session for it
                    </button>
                    <button
                        class="btn"
                        title="Start a Claude Code cloud session for it: a runner with a profile starts it; it joins the crew and takes the task"
                        onClick={() => confirm(`Start a cloud session for #${t.id}${t.model ? ` on ${modelLabel(t.model)}` : ''}?`) && cloudForTask(t.id)}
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
                    <button class="btn danger push" onClick={() => confirm(`Cancel #${t.id}?`) && act('cancel', { id: t.id, text: 'cancelled by operator' })}>
                        Cancel task
                    </button>
                </div>
            )}
        </div>
    );
}
