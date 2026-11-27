// Sessions crew started: workers under the coordinator that started them, one open at a time.

import { signal } from 'sigx';
import { MODES, MODEL_CHOICES, ended, modelLabel, sessionModel, cloudUrl, cloudAsSession, type Session, type Line, type HandoffRecord } from '../api';
import { st, ui, tr, sp, talk, now, liveRunners, act, refresh, spawnSession, backToSessions, sayToSession, CLOUD, go, onPaste, onDrop, dropImage, toBottom, type SessTab, modelChoices, effortChoices } from '../store';
import { ago, osLabel, money } from '../util';
import { Icon, Header } from '../ui';
import { Markdown } from '../markdown';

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
// coordinator and its predecessors read as one tree instead of one per generation.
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
        const parent = after !== undefined ? byId.get(after) : starter ? newest(starter) : undefined;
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
    // Cloud sessions crew started sit in the list too, under whoever started them.
    const all = [...st.sessions, ...st.cloudStarts.map(cloudAsSession)];
    const { roots, kids } = tree(all, st.handoffs);
    const succ = new Map(st.handoffs.map((h) => [h.fromSession, h.toSession]));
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
                        {s.role === 'coordinator' && <span class="pill coord">coordinator</span>}
                        {s.role === 'cloud' && s.status !== 'cloud' && <span class="pill cloud">cloud</span>} {s.title || '(untitled)'}
                        {succ.has(s.id) && <span class="dim sm"> → handed over to {succ.get(s.id)}</span>}
                    </span>
                    {(s.context ?? 0) > 0 && (
                        <span class={`ctx-mini ${st.contextLimit > 0 && (s.context ?? 0) >= st.contextLimit * 0.8 ? 'hot' : ''}`} title="Tokens in its context now">
                            {tok(s.context ?? 0)}
                        </span>
                    )}
                    <span class="sess-meta">
                        <span class={`chip st-${s.status}`}>{s.status}</span>
                        {/* Which machine it runs on: workers sit under the session that started them,
                            so a Mac worker under a PC coordinator would otherwise look like the rest. */}
                        <span class={`machine os-${s.os}`} title={`Runs on ${s.runner} (${osLabel(s.os)})`}>
                            {s.runner}
                        </span>
                        {depth === 0 && s.by && s.by !== 'operator' && <span title="Started by">by {s.by}</span>}
                        {s.profile && <span>{s.profile}</span>}
                        <span class={s.wantModel ? 'warn' : ''} title={s.wantModel ? `Asked ${modelLabel(s.wantModel)}; its week is used up` : 'Model'}>{sessionModel(s)}</span>
                        {s.cost > 0 && <span>{money(s.cost)}</span>}
                        {s.role === 'cloud' ? (
                            s.agent && <span class="mono">as {s.agent}</span>
                        ) : (
                            <span>{s.status === 'working' ? `turn ${s.turns + 1}` : `${s.turns} turns`} · {s.steps ?? 0} steps</span>
                        )}
                        <span>{ago(s.updated, now.value)}</span>
                    </span>
                </span>
            </button>
            {Children(s, depth)}
        </div>
    );

    // A session's children: the live ones, then the ended ones folded into one row (all of them
    // under the Ended filter, or once unfolded, or when the selected session is among them).
    const Children = (s: Session, depth: number): any => {
        const list = (kids.get(s.id) ?? []).filter(anyMatch).sort(recent);
        const done = list.filter((k) => ended(k) && !(kids.get(k.id) ?? []).some((x) => !ended(x)));
        const open = ui.sessFilter === 'ended' || fold.open.includes(s.id) || done.some((k) => k.id === ui.session) || done.length <= 2;
        const live = open ? list : list.filter((k) => !done.includes(k));
        return (
            <>
                {live.map((k) => Item(k, depth + 1))}
                {!open && (
                    <button class="sess child fold" style={depth > 0 ? `padding-left:${16 + (depth + 1) * 14}px` : ''} onClick={() => (fold.open = [...fold.open, s.id])}>
                        <span class="elbow" aria-hidden="true" />
                        <span class="dim">+ {done.length} ended ({summary(done)})</span>
                    </button>
                )}
                {open && done.length > 2 && fold.open.includes(s.id) && (
                    <button class="sess child fold" style={depth > 0 ? `padding-left:${16 + (depth + 1) * 14}px` : ''} onClick={() => (fold.open = fold.open.filter((x) => x !== s.id))}>
                        <span class="elbow" aria-hidden="true" />
                        <span class="dim">fold the ended ones</span>
                    </button>
                )}
            </>
        );
    };

    return (
        <div class="sess-page">
            <div class={`split sess-split ${ui.spawning || cur ? 'has-sel' : ''}`}>
                <section class="card list-pane" aria-label="Session list">
                    {/* What the page header held, at the top of the list (as Claude's sidebar has New chat). */}
                    <div class="list-top">
                        <div class="list-title-row">
                            <h1 class="list-title">Sessions</h1>
                            <button class="btn primary sm" onClick={() => (ui.spawning = true)} title="Start a session on a runner">
                                {Icon('plus', 16)} New
                            </button>
                        </div>
                        <div class="seg seg-full" role="group" aria-label="Filter sessions">
                            {(['active', 'ended', 'all'] as const).map((f) => (
                                <button key={f} aria-pressed={ui.sessFilter === f ? 'true' : 'false'} class={ui.sessFilter === f ? 'on' : ''} onClick={() => (ui.sessFilter = f)}>
                                    {f === 'all' ? `All ${all.length}` : f === 'active' ? `Active ${active}` : `Ended ${all.length - active}`}
                                </button>
                            ))}
                        </div>
                    </div>
                    <div class="list-scroll">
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
                    </div>
                    <div class="list-foot dim sm">
                        <span>
                            {liveRunners.value.length} runner{liveRunners.value.length === 1 ? '' : 's'} · {money(today)} today
                        </span>
                        {all.length - active > 0 && (
                            <button
                                class="btn sm ghost"
                                title="Take every ended session (failed, exited, lost) off the hub"
                                onClick={() => {
                                    const ids = st.sessions.filter((x) => ended(x)).map((x) => x.id);
                                    if (confirm(`Remove ${ids.length} ended session${ids.length === 1 ? '' : 's'}? Their transcripts go; handover notes stay.`)) act('session-remove', { ids }).then(refresh);
                                }}
                            >
                                Clear {all.length - active} ended
                            </button>
                        )}
                    </div>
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
                        <option value={CLOUD}>Claude Code cloud (started by a runner)</option>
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
                    <select model={() => sp.model}>
                        {modelChoices().map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                </label>
                {sp.on !== CLOUD && (
                    <label class="field">
                        Effort
                        <select model={() => sp.effort}>
                            {effortChoices().map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                    </label>
                )}
            </div>
            {sp.on === CLOUD ? (
                <label class="field">
                    Repository
                    <input placeholder="Default: the hub's (CREW_CLOUD_REPO or its PR ledger repo)" model={() => sp.repo} />
                </label>
            ) : (
                <label class="field">
                    Directory
                    <input placeholder="Default: the runner's first root" model={() => sp.dir} />
                </label>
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
        // "(andii-alien01-s1) text": said by someone other than who started it; "[crew] ...": crew's own.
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

function Detail(cur: Session, workers: Session[]) {
    const live = !ended(cur);
    // Asked to wind down and hand over, and it hasn't (nor been told otherwise since): shown for
    // a few hours, with when; after that it has plainly carried on.
    const winding = live && (cur.relievedAt ?? 0) > 0 && now.value - (cur.relievedAt ?? 0) < 6 * 3600000;
    const WorkerRow = (w: Session) => (
                        <div key={w.id} class="worker">
                            <button class="linkish" onClick={() => go('sessions', w.id)}>
                                <span class="mono dim">{w.id}</span> {w.title}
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
    // A tab this session doesn't have (it started no workers, took over from nobody): its chat.
    const tab: SessTab = (ui.sessTab === 'workers' && workers.length === 0) || (ui.sessTab === 'handoffs' && handoffs.length === 0) ? 'chat' : ui.sessTab;
    const TabBtn = (id: SessTab, label: string) => (
        <button key={id} role="tab" aria-selected={tab === id ? 'true' : 'false'} class={tab === id ? 'on' : ''} onClick={() => { ui.sessTab = id; if (id === 'chat') toBottom(); }}>
            {label}
        </button>
    );
    const relieve = () => act('relieve', { session: cur.id });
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
                        {cur.title || '(untitled)'}
                    </h2>
                    <span class={`chip st-${cur.status}`}>{STATUS_TEXT[cur.status] ?? cur.status}</span>
                    <span class="top-actions">
                        {cur.status === 'working' && (
                            <button class="btn sm" onClick={() => act('interrupt', { session: cur.id })} title="Stop the current turn; the session stays">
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
                                    <button role="menuitem" title="Ask it to wind down: commit, write notes, hand over to a fresh session" onClick={relieve}>
                                        Relieve (it hands over)
                                    </button>
                                )}
                                <button role="menuitem" onClick={handOver}>
                                    {live ? 'Hand over now, from its transcript' : 'Continue in a new session'}
                                </button>
                                {live && (
                                    <button role="menuitem" onClick={() => confirm(`Stop ${cur.id}?`) && act('stop', { session: cur.id })}>
                                        Stop
                                    </button>
                                )}
                                {live && (
                                    <button role="menuitem" class="danger" onClick={() => confirm(`Kill ${cur.id} now?`) && act('kill', { session: cur.id })}>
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
                <div class="top-facts dim sm">
                    {cloud && <span class="pill cloud">cloud</span>}
                    {cloud && cur.agent && <span class="mono">as {cur.agent}</span>}
                    <span>{cur.runner}</span>
                    <span>{cur.profile || 'default'}</span>
                    <span>{cloud ? (cur.model ? modelLabel(cur.model) : 'default model') : sessionModel(cur)}</span>
                    {!cloud && <span>{money(cur.cost)}</span>}
                    {page && (
                        <a href={page} target="_blank" rel="noreferrer">
                            open on claude.ai {Icon('external', 11)}
                        </a>
                    )}
                    {(cur.context ?? 0) > 0 && <span>{tok(cur.context ?? 0)} context</span>}
                    {cur.continues && (
                        <a href={`#/sessions/${cur.continues}`} onClick={(e: Event) => { e.preventDefault(); go('sessions', cur.continues as string); }}>
                            continues {cur.continues}
                        </a>
                    )}
                </div>
                <nav class="tabs" role="tablist" aria-label="Session">
                    {TabBtn('chat', 'Chat')}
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

            {tab === 'details' && (
                <div class="tab-body">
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
    const send = (e: Event) => sayToSession(e);
    const cloud = cur.role === 'cloud';
    if (cloud) {
        const page = cloudUrl(cur.claudeId);
        return (
            <div class="composer-wrap">
                <div class={`notice${live ? '' : ' warn'}`}>
                    {live
                        ? 'A cloud session: what you send goes into its chat on claude.ai (through the runner that started it); its replies show here at the end of each of its turns.'
                        : `${cur.exit || cur.status}. crew can't archive a claude.ai session; `}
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
                    placeholder={live ? `Reply to ${cur.id}…` : `Say something to resume ${cur.id}…`}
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
                <label class="ctl-model" title={live ? 'Its next request runs on this model; same conversation' : 'It resumes on this model'}>
                    <span class="sr-only">Model</span>
                    <select
                        value={cur.model}
                        onChange={(e: Event) => {
                            const v = (e.target as HTMLSelectElement).value;
                            if (v !== cur.model) act('session-model', { session: cur.id, model: v }).then(refresh);
                        }}
                    >
                        {modelChoices().map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        {cur.model && !MODEL_CHOICES.some(([v]) => v === cur.model) && <option value={cur.model}>{modelLabel(cur.model)}</option>}
                    </select>
                </label>
                <label class="ctl-model" title={live ? 'Reasoning effort: Claude Code takes it when a session starts, so it applies from its next start (a resume)' : 'It resumes on this effort'}>
                    <span class="sr-only">Effort</span>
                    <select
                        value={cur.effort ?? ''}
                        onChange={(e: Event) => {
                            const v = (e.target as HTMLSelectElement).value;
                            if (v !== (cur.effort ?? '')) act('session-effort', { session: cur.id, effort: v || 'default' }).then(refresh);
                        }}
                    >
                        {effortChoices().map(([v, l]) => <option key={v} value={v}>{l === 'Default effort' ? 'Default effort' : l.startsWith('Crew default') ? l : `${l} effort`}</option>)}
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



// Which ended groups are unfolded (by parent session id).
const fold = signal({ open: [] as string[] });

function summary(list: Session[]): string {
    const n = new Map<string, number>();
    for (const s of list) n.set(s.status, (n.get(s.status) ?? 0) + 1);
    return [...n.entries()].map(([k, v]) => `${v} ${k}`).join(', ');
}
