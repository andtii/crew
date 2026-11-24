// Sessions crew started: workers under the coordinator that started them, one open at a time.

import { MODES, ended, type Session, type Line } from '../api';
import { st, ui, tr, sp, talk, now, liveRunners, act, refresh, spawnSession, backToSessions, sayToSession, go, onPaste, onDrop, dropImage } from '../store';
import { ago, osLabel, money } from '../util';
import { Icon, Header } from '../ui';
import { Markdown } from '../markdown';

const STATUS_TEXT: Record<string, string> = {
    queued: 'Queued',
    starting: 'Starting',
    working: 'Working',
    idle: 'Idle, waiting for you',
    stopping: 'Stopping',
    exited: 'Exited',
    failed: 'Failed',
    lost: 'Lost',
};

// Who started whom: a session's `by` is the crew name (`agent`) of the session that spawned it.
function tree(list: Session[]) {
    const byAgent = new Map(list.filter((s) => s.agent).map((s) => [s.agent, s]));
    const kids = new Map<string, Session[]>();
    const roots: Session[] = [];
    for (const s of list) {
        const parent = byAgent.get(s.by);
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

function matches(s: Session): boolean {
    return ui.sessFilter === 'all' || (ui.sessFilter === 'active' ? !ended(s) : ended(s));
}

const recent = (a: Session, b: Session) => Number(ended(a)) - Number(ended(b)) || b.updated - a.updated;

export function Sessions() {
    const all = st.sessions;
    const { roots, kids } = tree(all);
    const anyMatch = (s: Session): boolean => matches(s) || (kids.get(s.id) ?? []).some(anyMatch);
    const shown = roots.filter(anyMatch).sort(recent).slice(0, 60);
    const active = all.filter((s) => !ended(s)).length;
    const cur = all.find((s) => s.id === ui.session) ?? null;
    const today = all.filter((s) => now.value - s.created < 86400000).reduce((n, s) => n + s.cost, 0);

    const Item = (s: Session, depth: number): any => (
        <div key={s.id}>
            <button
                class={`sess ${depth > 0 ? 'child' : ''} ${ui.session === s.id && !ui.spawning ? 'sel' : ''} ${ended(s) ? 'ended' : ''}`}
                style={depth > 1 ? `padding-left:${16 + depth * 14}px` : ''}
                onClick={() => go('sessions', s.id)}
            >
                {depth > 0 && <span class="elbow" aria-hidden="true" />}
                <span class="sid mono">{s.id}</span>
                <span class="grow">
                    <span class="sess-title">
                        {s.role === 'coordinator' && <span class="pill coord">coordinator</span>} {s.title || '(untitled)'}
                    </span>
                    <span class="sess-meta">
                        <span class={`chip st-${s.status}`}>{s.status}</span>
                        {s.profile && <span>{s.profile}</span>}
                        {s.cost > 0 && <span>{money(s.cost)}</span>}
                        <span>{s.status === 'working' ? `turn ${s.turns + 1}` : `${s.turns} turns`} · {s.steps ?? 0} steps</span>
                        <span>{ago(s.updated, now.value)}</span>
                    </span>
                </span>
            </button>
            {(kids.get(s.id) ?? []).sort(recent).map((k) => Item(k, depth + 1))}
        </div>
    );

    return (
        <div class="stack">
            {Header(
                'Sessions',
                'Workers sit under the coordinator that started them. Pick one to read and steer it.',
                <div class="row-gap wrap">
                    <div class="seg" role="group" aria-label="Filter sessions">
                        {(['all', 'active', 'ended'] as const).map((f) => (
                            <button key={f} aria-pressed={ui.sessFilter === f ? 'true' : 'false'} class={ui.sessFilter === f ? 'on' : ''} onClick={() => (ui.sessFilter = f)}>
                                {f === 'all' ? `All ${all.length}` : f === 'active' ? `Active ${active}` : `Ended ${all.length - active}`}
                            </button>
                        ))}
                    </div>
                    <span class="dim sm">
                        {liveRunners.value.length} runners · {money(today)} today
                    </span>
                    <button class="btn primary" onClick={() => (ui.spawning = true)}>
                        {Icon('plus', 16)} New session
                    </button>
                </div>,
            )}

            <div class={`split sess-split ${ui.spawning || cur ? 'has-sel' : ''}`}>
                <section class="card list-pane" aria-label="Session list">
                    {all.length === 0 && (
                        <div class="empty-row">
                            {st.runners.length === 0 ? 'No runners yet. On a machine: crew runner --root ~/code' : 'No sessions yet.'}
                        </div>
                    )}
                    {all.length > 0 && shown.length === 0 && <div class="empty-row">No {ui.sessFilter} sessions.</div>}
                    {shown.map((s) => (
                        <div key={s.id} class="sess-group">
                            {Item(s, 0)}
                        </div>
                    ))}
                </section>

                <section class="card detail-pane" aria-label="Session">
                    {ui.spawning || !cur ? SpawnOrEmpty(!ui.spawning) : Detail(cur, kids.get(cur.id) ?? [])}
                </section>
            </div>
        </div>
    );
}

function SpawnOrEmpty(empty: boolean) {
    if (empty) {
        return (
            <div class="empty-pane">
                <p>Select a session to follow it, talk to it, or stop it.</p>
                <button class="btn" onClick={() => (ui.spawning = true)}>
                    {Icon('plus', 16)} Start a new session
                </button>
            </div>
        );
    }
    const runner = sp.on ? st.runners.find((x) => x.name === sp.on) : liveRunners.value.length === 1 ? liveRunners.value[0] : undefined;
    const profiles = st.profiles.filter((p) => !runner || p.runner === runner.name);
    return (
        <form class="pane-body form" onSubmit={spawnSession}>
            <button type="button" class="btn sm back" onClick={backToSessions}>
                ← All sessions
            </button>
            <div class="pane-title">
                <h2>New session</h2>
                <button type="button" class="icon-btn" aria-label="Close" onClick={() => (ui.spawning = false)}>
                    {Icon('x', 16)}
                </button>
            </div>
            <label class="field">
                What should the session do?
                <textarea rows={6} placeholder="Goal, what's ruled out, files to look at, and when it counts as done." model={() => sp.prompt} />
            </label>
            <div class="fields">
                <label class="field">
                    Runner
                    <select model={() => sp.on}>
                        <option value="">{liveRunners.value.length === 1 ? liveRunners.value[0].name : 'Choose…'}</option>
                        {st.runners.map((r) => (
                            <option key={r.name} value={r.name}>
                                {r.name} ({osLabel(r.os)})
                            </option>
                        ))}
                    </select>
                </label>
                <label class="field">
                    Profile
                    <select model={() => sp.profile} title="Claude Code profile (subscription)">
                        <option value="">Runner's default</option>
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
                        <option value="">bypassPermissions (default)</option>
                        {MODES.filter((m) => m !== 'bypassPermissions').map((m) => (
                            <option key={m} value={m}>
                                {m}
                            </option>
                        ))}
                    </select>
                </label>
                <label class="field">
                    Model
                    <input placeholder="optional" model={() => sp.model} />
                </label>
            </div>
            <label class="field">
                Directory
                <input placeholder="Default: the runner's first root" model={() => sp.dir} />
            </label>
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
    if (l.kind === 'user')
        return (
            <li key={l.n} class="ln ln-user">
                <span class="ln-who">message</span>
                <div class="ln-prose ln-md">{Markdown(l.text)}</div>
            </li>
        );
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

function Detail(cur: Session, workers: Session[]) {
    const live = !ended(cur);
    const meta: [string, string][] = [
        ['Runner', `${cur.runner}${cur.os ? ` (${osLabel(cur.os)})` : ''}`],
        ['Crew name', cur.agent || '—'],
        ['Started by', cur.by],
        ['Profile', cur.profile || 'default'],
        ['Mode', cur.mode],
        ['Model', cur.model || 'default'],
        ['Folder', cur.dir],
        ['Cost', money(cur.cost)],
        ['Work', `${cur.turns} turns · ${cur.steps ?? 0} steps`],
        ['Started', new Date(cur.created).toLocaleString()],
    ];
    const handoffs = st.handoffs.filter((h) => h.toSession === cur.id);
    return (
        <div class="detail">
            <div class="pane-body detail-head">
                <div>
                    <button class="btn sm back" onClick={backToSessions}>
                        ← All sessions
                    </button>
                </div>
                <div class="row-gap wrap">
                    <span class="mono dim">{cur.id}</span>
                    <h2 class="detail-title">{cur.title || '(untitled)'}</h2>
                    <span class={`chip lg st-${cur.status}`}>{STATUS_TEXT[cur.status] ?? cur.status}</span>
                </div>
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
                {(cur.exit || cur.continues || ((cur.relievedAt ?? 0) > 0 && live)) && (
                    <div class="row-gap wrap sm">
                        {cur.exit && <span class="bad">{cur.exit}</span>}
                        {cur.continues && (
                            <a href={`#/sessions/${cur.continues}`} onClick={(e: Event) => { e.preventDefault(); go('sessions', cur.continues as string); }}>
                                Continues {cur.continues}
                            </a>
                        )}
                        {(cur.relievedAt ?? 0) > 0 && live && <span class="chip st-stopping">winding down</span>}
                    </div>
                )}
            </div>

            {workers.length > 0 && (
                <div class="pane-strip">
                    <span class="subhead inline">Workers</span>
                    {workers.map((w) => (
                        <button key={w.id} class="btn sm" onClick={() => go('sessions', w.id)}>
                            <span class="mono dim">{w.id}</span> {w.title} <span class="dim">{w.status} · {money(w.cost)}</span>
                        </button>
                    ))}
                </div>
            )}

            {handoffs.map((h) => (
                <details key={h.id} class="pane-strip handoff">
                    <summary>
                        Handoff #{h.id} from {h.from}
                        {h.auto ? ` (${h.auto})` : ''}: {h.tasks.length} task(s), {h.sessions.length} session(s)
                    </summary>
                    <pre class="body">{h.notes}</pre>
                </details>
            ))}

            <ol class="transcript" aria-label="Transcript">
                {tr.lines.length === 0 && <li class="dim ln">No transcript yet.</li>}
                {tr.lines.map(LineView)}
            </ol>

            <div class="pane-foot">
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
                <form class="row-gap" onSubmit={sayToSession} onDragOver={(e: DragEvent) => e.preventDefault()} onDrop={onDrop}>
                    <label class="grow">
                        <span class="sr-only">Message to {cur.id}</span>
                        <input
                            class="full"
                            placeholder={ended(cur) ? `Say something to resume ${cur.id} (paste images too)` : `Next message to ${cur.id}… (paste or drop images)`}
                            model={() => talk.text}
                            onPaste={onPaste}
                        />
                    </label>
                    <button class="btn primary" type="submit" disabled={talk.busy}>
                        {talk.busy ? 'Sending…' : 'Send'}
                    </button>
                </form>
                <div class="controls">
                    {live && (
                        <div class="ctl-group" role="group" aria-label="This turn">
                            <button class="btn" onClick={() => act('interrupt', { session: cur.id })} title="Stop the current turn; the session stays">
                                Interrupt
                            </button>
                            <button class="btn" onClick={() => confirm(`Stop ${cur.id}?`) && act('stop', { session: cur.id })} title="End the session cleanly">
                                Stop
                            </button>
                        </div>
                    )}
                    <div class="ctl-group" role="group" aria-label="Hand over">
                        <button class="btn" title="Ask it to wind down: commit, write notes, hand over to a fresh session on another subscription" onClick={() => act('relieve', { session: cur.id })}>
                            Relieve
                        </button>
                        <button
                            class="btn"
                            title="Hand over for it now, from its transcript (it is at its limit, stuck or gone)"
                            onClick={() => confirm(`Hand ${cur.id} over now, from its transcript?`) && act('relieve', { session: cur.id, force: true }).then(refresh)}
                        >
                            Hand over now
                        </button>
                    </div>
                    {live && (
                        <button class="btn danger push" title="End it now, mid-step" onClick={() => confirm(`Kill ${cur.id} now?`) && act('kill', { session: cur.id })}>
                            Kill session
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
}

