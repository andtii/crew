// What every project shares: how the machines and subscriptions are split, then machines (runners) with what runs on them, the members (agents) by machine,
// the subscriptions (profiles), the hub's graphs, and updates; one tab at a time.

import type { Runner, ProfileRow, UsageWindow, Agent, Session, StatSample, DayStat } from '../api';
import { PreviewRow, PreviewForm } from '../previews';
import { ended, MODEL_CHOICES, EFFORT_CHOICES, profileEngine } from '../api';
import { ghRefs, reposOf, st, ui, msg, lg, now, agents, agentTasks, liveRunners, checking, send, signIn, sendCode, expiresSoon, checkUsage, modelChoices, go, stats, loadStats, act, refresh, type FleetTab } from '../store';
import { ago, liveness, LIVENESS_TEXT, osLabel, gb, windowLabel, usagePct, money } from '../util';
import { Icon, Ref, Meter, Card, Header } from '../ui';
import { Updates, RunnerUpdate } from './updates';
import { Shares } from './shares';
import { LineChart, ColumnChart, niceMax, type Series } from '../charts';

const HOUR = 3600000;

export function Fleet() {
    const list = [...agents.value].sort((a, b) => b.lastSeen - a.lastSeen);
    const live = list.filter((a) => liveness(a, now.value) === 'live').length;
    const ready = st.profiles.filter((p) => p.state === 'ready').length;
    const behind = st.hub ? st.runners.filter((r) => now.value - r.lastSeen < 90000 && r.supervised && st.hub?.dist && r.build !== st.hub.dist).length : 0;
    const tab = ui.fleetTab;
    if (tab === 'stats') loadStats();
    const TabBtn = (id: FleetTab, label: string) => (
        <button key={id} role="tab" aria-selected={tab === id ? 'true' : 'false'} class={tab === id ? 'on' : ''} onClick={() => { ui.fleetTab = id; if (id === 'stats') loadStats(true); }}>
            {label}
        </button>
    );
    return (
        <div class="stack">
            {Header('Fleet', st.projects.length > 0 ? 'Machines and subscriptions belong to you, not to a project. Here you share them out.' : 'The machines the crew runs on, who is on them, the subscriptions they use, and how it has gone.')}
            <nav class="tabs page-tabs" role="tablist" aria-label="Fleet">
                {TabBtn('shares', st.projects.length > 0 ? 'Shares' : 'At a glance')}
                {TabBtn('machines', `Machines ${liveRunners.value.length}/${st.runners.length}`)}
                {TabBtn('members', `Members ${live} live`)}
                {TabBtn('subs', `Subscriptions ${ready}/${st.profiles.length}`)}
                {TabBtn('stats', 'Stats')}
                {TabBtn('updates', behind > 0 ? `Updates, ${behind} behind` : 'Updates')}
            </nav>
            {tab === 'shares' && Shares()}
            {tab === 'machines' && Machines()}
            {tab === 'members' && Members(list)}
            {tab === 'subs' && Subscriptions()}
            {tab === 'stats' && StatsView()}
            {tab === 'updates' && Updates()}
        </div>
    );
}

// ---------- machines: one card each, with what runs there ----------

function Machines() {
    if (st.runners.length === 0) return <div class="card empty-row">No runners. On a machine: crew runner --root ~/code</div>;
    const order = [...st.runners].sort((a, b) => Number(now.value - b.lastSeen < 90000) - Number(now.value - a.lastSeen < 90000) || a.name.localeCompare(b.name));
    return <div class="two">{order.map(MachineCard)}</div>;
}

function MachineCard(r: Runner) {
    const up = now.value - r.lastSeen < 90000;
    const m = r.machine;
    const stale = m ? now.value - m.at > 120000 : false;
    // Measured CPU (top, /proc/stat, Windows' own), not the load average, which also counts what
    // waits for a core and so reads 100% whenever more runs than there are cores.
    const cpu = m ? (m.cpu >= 0 ? m.cpu : m.load1 >= 0 ? m.load1 / Math.max(1, m.cores) : -1) : -1;
    const here = st.sessions.filter((s) => s.runner === r.name && !ended(s));
    const subs = st.profiles.filter((p) => p.runner === r.name);
    const people = agents.value.filter((a) => a.host === r.host && liveness(a, now.value) === 'live' && !st.sessions.some((s) => s.agent === a.name));
    return (
        <section key={r.name} class="card" aria-label={r.name}>
            <div class="card-head">
                <h2>
                    <span class="mono">{r.name}</span>{' '}
                    <span class="count">
                        {osLabel(r.os)}
                        {m ? ` · ${m.cores} cores` : ''}
                        {r.host && r.host !== r.name ? ` · ${r.host}` : ''}
                    </span>
                </h2>
                {!up ? (
                    <span class="chip st-failed">down · {ago(r.lastSeen, now.value)}</span>
                ) : stale ? (
                    <span class="chip st-failed">stale report</span>
                ) : m && m.room === 0 ? (
                    <span class="chip st-idle">full</span>
                ) : (
                    <span class="chip st-working">{m && m.room > 0 ? `room for ~${m.room}` : 'up'}</span>
                )}
            </div>
            <div class="box">
                {m && (
                    <div class="meters">
                        {cpu >= 0 && Meter('CPU', cpu, m.load1 >= 0 ? `load ${m.load1.toFixed(1)} on ${m.cores} cores` : '')}
                        {m.memTotal > 0 && Meter('Memory', 1 - m.memAvail / m.memTotal, `${gb(m.memAvail)} free of ${gb(m.memTotal)}`)}
                        {m.diskTotal > 0 && Meter('Disk', 1 - m.diskAvail / m.diskTotal, `${gb(m.diskAvail)} free`)}
                    </div>
                )}
                <div class="dim sm row-gap wrap">
                    {m && m.load1 >= 0 && <span>load {m.load1.toFixed(1)}</span>}
                    {m && m.sessionsRss > 0 && <span>sessions use {gb(m.sessionsRss)}</span>}
                    {m && m.maxSessions > 0 && <span>max {m.maxSessions}</span>}
                    {r.roots.length > 0 && <span class="mono">{r.roots.join(', ')}</span>}
                    {r.bypass && <span>bypass by default</span>}
                </div>
                {RunnerUpdate(r)}
            </div>
            <div class="box">
                <div class="subhead inline">Sessions here <span class="count">{here.length}</span></div>
                {here.length === 0 ? <span class="dim sm">None running.</span> : here.map(SessionLine)}
            </div>
            {up && r.previews && (
                <div class="box">
                    <div class="subhead inline">Previews</div>
                    {st.previews.filter((p) => p.runner === r.name).map(PreviewRow)}
                    {PreviewForm(r.name, '')}
                </div>
            )}
            {subs.length > 0 && (
                <div class="box">
                    <div class="subhead inline">Subscriptions</div>
                    {subs.map((p) => {
                        const worst = p.usage.reduce((mx, w) => Math.max(mx, usagePct(w, now.value)), -1);
                        return (
                            <div key={p.name} class="mini-row">
                                <span class="mono">{p.name}</span>
                                <span class={`chip ${PSTATE[p.state]}`}>{p.state === 'limited' ? `limited ${ago(now.value, p.limitedUntil)}` : p.state}</span>
                                <span class="dim sm">{p.running} on this machine{cloudText(p)}</span>
                                <span class="push">{worst >= 0 ? Meter('Most used', worst / 100) : <span class="dim sm">usage unknown</span>}</span>
                            </div>
                        );
                    })}
                </div>
            )}
            {people.length > 0 && (
                <div class="box">
                    <div class="subhead inline">Also here</div>
                    <div class="dim sm">{people.map((a) => a.name).join(', ')}</div>
                </div>
            )}
        </section>
    );
}

const SessionLine = (s: Session) => (
    <a key={s.id} class="mini-row link-row" href={`#/sessions/${s.id}`} onClick={(e: Event) => { e.preventDefault(); go('sessions', s.id); }}>
        <span class="mono dim">{s.id}</span>
        <span class="grow ellipsis">{s.title}</span>
        <span class={`chip st-${s.status}`}>{s.status}</span>
        <span class="dim sm">{s.profile || 'default'}</span>
    </a>
);

// ---------- members: by machine, the ones gone for a while folded away ----------

function Members(list: Agent[]) {
    const gone = list.filter((a) => liveness(a, now.value) === 'gone');
    const shown = ui.showGone ? list : list.filter((a) => liveness(a, now.value) !== 'gone');
    const hosts = [...new Set(shown.map((a) => a.host || 'elsewhere'))].sort((a, b) => count(shown, b) - count(shown, a) || a.localeCompare(b));
    return (
        <>
            <form class="card compose-bar" onSubmit={send}>
                <span class="strong">Message</span>
                <label>
                    <span class="sr-only">To</span>
                    <select model={() => msg.to}>
                        <option value="all">Everyone</option>
                        {list.filter((a) => liveness(a, now.value) !== 'gone').map((a) => (
                            <option key={a.name} value={a.name}>
                                {a.name}
                            </option>
                        ))}
                    </select>
                </label>
                <label class="grow">
                    <span class="sr-only">Message</span>
                    <input class="full" placeholder="Say something to the crew…" model={() => msg.text} />
                </label>
                <button class="btn primary" type="submit">
                    Send
                </button>
            </form>
            <div class="row-gap wrap sm">
                <span class="legend">
                    <span><span class="dot live" />Live</span>
                    <span><span class="dot lapsed" />Watch stopped</span>
                    <span><span class="dot quiet" />Quiet</span>
                    <span><span class="dot gone" />Gone</span>
                </span>
                {gone.length > 0 && (
                    <button class="btn sm ghost push" onClick={() => (ui.showGone = !ui.showGone)}>
                        {ui.showGone ? `Hide the ${gone.length} gone` : `Show ${gone.length} gone (not seen for 30 min)`}
                    </button>
                )}
            </div>
            {shown.length === 0 && <div class="card empty-row">Nobody active. {gone.length > 0 ? 'Show the gone ones above.' : 'In a session: crew join <name> --tags …'}</div>}
            {hosts.map((h) => {
                const group = shown.filter((a) => (a.host || 'elsewhere') === h);
                const os = group[0]?.os ?? '';
                return Card(
                    { title: h, count: `${osLabel(os)} · ${group.filter((a) => liveness(a, now.value) === 'live').length} live of ${group.length}`, id: `fl-host-${h}` },
                    <div class="agents">{group.map(AgentRow)}</div>,
                );
            })}
        </>
    );
}

const count = (list: Agent[], host: string) => list.filter((a) => (a.host || 'elsewhere') === host).length;

function AgentRow(a: Agent) {
    const lv = liveness(a, now.value);
    const tasks = agentTasks(a.name);
    const refs = ghRefs(a.project ?? '', a.status, ...tasks.flatMap((t) => [t.title, t.body, ...t.notes.map((n) => n.text)]));
    return (
        <div key={a.name} class={`agent-row member-row ${lv}`}>
            <span class="agent-name">
                <span class={`dot ${lv}`} title={LIVENESS_TEXT[lv]} />
                <span class="mono strong">{a.name}</span>
                {a.link && (
                    <a class="tag" href={a.link} target="_blank" rel="noreferrer" title="Open this cloud session on claude.ai">
                        cloud {Icon('external', 11)}
                    </a>
                )}
            </span>
            <span class="agent-doing">
                <span class="sm">{a.status || <span class="dim">idle</span>}</span>
                {tasks.map((t) => (
                    <a key={t.id} class="agent-task" href={`#/tasks/${t.id}`} onClick={(e: Event) => { e.preventDefault(); go('tasks', String(t.id)); }}>
                        T-{t.id} {t.title}
                    </a>
                ))}
                {refs.length > 0 && <span class="refs">{refs.map(Ref)}</span>}
            </span>
            <span class="tags">
                {a.profile && a.profile !== 'default' && <span class="tag">{a.profile}</span>}
                {a.tags.map((g) => (
                    <span key={g} class="tag">
                        {g}
                    </span>
                ))}
            </span>
            <span class="agent-seen">
                {lv === 'lapsed' ? (
                    <span class="warn sm" title={`Its crew watch last listened ${new Date(a.lastWatch ?? 0).toLocaleString()}`}>
                        watch stopped {ago(a.lastWatch ?? 0, now.value)} ago
                    </span>
                ) : (
                    <span class="dim sm" title={new Date(a.lastSeen).toLocaleString()}>
                        {ago(a.lastSeen, now.value)} ago
                    </span>
                )}
                <a class="sm" href="#/tasks" onClick={(e: Event) => { e.preventDefault(); ui.filter = a.name; go('tasks'); }}>
                    Tasks
                </a>
            </span>
        </div>
    );
}

// ---------- subscriptions: by runner ----------

// What sessions run on when they don't say: the crew's default model and reasoning effort.
function SessionDefaults() {
    return Card(
        { title: 'Session defaults', count: 'for every spawn, handover and resume that doesn\'t name its own', id: 'fl-defaults' },
        <div class="box">
            <div class="row-gap wrap">
                <label class="field inline-field">
                    Model
                    <select
                        value={st.defaultModel}
                        onChange={(e: Event) => act('default-model', { model: (e.target as HTMLSelectElement).value || 'none' }).then(refresh)}
                    >
                        <option value="">Each subscription's default</option>
                        {MODEL_CHOICES.filter(([v]) => v !== '').map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                </label>
                {st.profiles.some((p) => profileEngine(p) === 'codex') && (
                    <label class="field inline-field">
                        Codex model
                        <select
                            value={st.defaultCodexModel}
                            onChange={(e: Event) => act('default-model', { model: (e.target as HTMLSelectElement).value || 'none', engine: 'codex' }).then(refresh)}
                        >
                            <option value="">Each subscription's default</option>
                            {modelChoices('codex').filter(([v]) => v !== '').map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                    </label>
                )}
                <label class="field inline-field">
                    Effort
                    <select
                        value={st.defaultEffort}
                        onChange={(e: Event) => act('default-effort', { effort: (e.target as HTMLSelectElement).value || 'none' }).then(refresh)}
                    >
                        <option value="">Claude Code's default</option>
                        {EFFORT_CHOICES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select>
                </label>
            </div>
            <div class="dim sm">A session started with its own model or effort keeps it. Effort applies when a session starts or resumes; cloud sessions take their routine's.</div>
        </div>,
    );
}

// When crew takes its sessions off a subscription that runs out.
function Switching() {
    const p = st.usagePolicy;
    if (!p) return null;
    const save = (body: Record<string, unknown>) => act('usage-policy', body).then(refresh);
    return Card(
        { title: 'When a subscription runs out', id: 'fl-switch' },
        <div class="box">
            <div class="row-gap wrap">
                <label class="check sm">
                    <input type="checkbox" checked={!p.owner} onChange={(e: Event) => save({ text: (e.target as HTMLInputElement).checked ? 'off' : 'on' })} /> Move sessions to another subscription by themselves
                </label>
                {!p.owner && (
                    <label class="field inline-field">
                        From
                        <select value={String(p.at)} onChange={(e: Event) => save({ at: Number((e.target as HTMLSelectElement).value) })}>
                            {[...new Set([80, 85, 90, 95, 98, 100, p.at])].sort((a, b) => a - b).map((n) => <option key={n} value={String(n)}>{n}% used</option>)}
                        </select>
                    </label>
                )}
            </div>
            <div class="dim sm">
                {p.owner
                    ? 'Nothing moves: a session stops at its limit until that resets. Only the coordinators hear that a subscription fills up.'
                    : 'A session moves when its turn ends, on the same machine, with its whole conversation. Without another subscription with room it carries on by itself when its limit resets. Cloud and Codex sessions, and ones you started yourself, can’t move.'}
            </div>
        </div>,
    );
}

function Subscriptions() {
    if (st.profiles.length === 0) return <>{SessionDefaults()}<div class="card empty-row">No profiles reported yet.</div></>;
    const runners = [...new Set(st.profiles.map((p) => p.runner))].sort();
    return (
        <>
            {SessionDefaults()}
            {Switching()}
            <div class="row-gap wrap">
                <span class="dim sm">Usage as each runner last read it; the runners check every 10 minutes.</span>
                <button class="btn sm push" onClick={checkUsage} disabled={checking.on} title="Asks each profile whether it is signed in and how much usage is left (free, no model call)">
                    {checking.on ? 'Checking…' : 'Check usage now'}
                </button>
            </div>
            <div class="two">
                {runners.map((rn) => {
                    const ps = st.profiles.filter((p) => p.runner === rn);
                    return Card({ title: rn, count: `${ps.filter((p) => p.state === 'ready').length} of ${ps.length} ready`, id: `fl-subs-${rn}` }, <div>{ps.map(ProfileBox)}</div>);
                })}
            </div>
        </>
    );
}

// ---------- stats: the hub's samples (5 min, a day) and day totals (a month) ----------

const pct = (v: number) => `${Math.round(v * 100)}%`;

function StatsView() {
    const d = stats.data;
    if (!d) return <div class="card empty-row">{stats.loading ? 'Reading the hub’s numbers…' : 'No numbers from the hub yet (it needs crew 0.3.8 or later).'}</div>;
    const todayKey = new Date(d.now).toISOString().slice(0, 10);
    const yKey = new Date(d.now - 24 * HOUR).toISOString().slice(0, 10);
    const day = (k: string) => d.days.find((x) => x.day === k);
    const t = day(todayKey);
    const y = day(yKey);
    // The last 14 days, a day with nothing at 0.
    const keys: string[] = [];
    for (let i = 13; i >= 0; i--) keys.push(new Date(d.now - i * 24 * HOUR).toISOString().slice(0, 10));
    const days = keys.map((k) => day(k) ?? { day: k, cost: 0, started: 0, turns: 0, handoffs: 0 });
    const working = st.sessions.filter((s) => ['working', 'starting', 'queued'].includes(s.status)).length;
    const waiting = st.sessions.filter((s) => s.status === 'idle').length;
    const sm = d.samples;
    const times = sm.map((x) => x.at);
    // Machines in a fixed order (by name), so a machine keeps its color.
    const names = [...new Set(sm.flatMap((x) => x.runners.map((r) => r.name)))].sort();
    const by = (f: 'cpu' | 'mem'): Series[] => names.slice(0, 8).map((n, i) => ({ name: n, slot: i + 1, values: sm.map((x) => x.runners.find((r) => r.name === n)?.[f] ?? -1) }));
    const sessMax = niceMax(Math.max(1, ...sm.map((x) => Math.max(x.working, x.idle))));
    const delta = t && y && y.cost > 0 ? (t.cost - y.cost) / y.cost : null;
    return (
        <>
            <div class="tiles stat-tiles">
                <div class="tile">
                    <span class="tile-label">Cost today</span>
                    <span class="tile-value">{money(t?.cost ?? 0)}</span>
                    <span class="tile-sub">{delta === null ? (y ? `yesterday ${money(y.cost)}` : 'since midnight UTC') : `${delta >= 0 ? '+' : ''}${Math.round(delta * 100)}% vs yesterday (${money(y?.cost ?? 0)})`}</span>
                </div>
                <div class="tile">
                    <span class="tile-label">Sessions now</span>
                    <span class="tile-value">{working + waiting}</span>
                    <span class="tile-sub">{working} working · {waiting} waiting for input</span>
                </div>
                <div class="tile">
                    <span class="tile-label">Started today</span>
                    <span class="tile-value">{t?.started ?? 0}</span>
                    <span class="tile-sub">{t?.handoffs ?? 0} handover{(t?.handoffs ?? 0) === 1 ? '' : 's'}</span>
                </div>
                <div class="tile">
                    <span class="tile-label">Turns today</span>
                    <span class="tile-value">{t?.turns ?? 0}</span>
                    <span class="tile-sub">{t && t.turns > 0 ? `${money(t.cost / t.turns)} a turn` : 'replies the sessions finished'}</span>
                </div>
            </div>
            {Card(
                { title: 'Cost per day', count: 'last 14 days, UTC', id: 'st-cost' },
                <div class="box">
                    {ColumnChart({
                        id: 'cost', title: 'Cost per day, last 14 days', labels: days.map((x) => x.day.slice(5)), values: days.map((x) => x.cost), fmt: (v) => money(v), tickFmt: (v) => `$${Math.round(v).toLocaleString()}`,
                        tip: (i) => `${days[i].started} started · ${days[i].turns} turns · ${days[i].handoffs} handovers`,
                    })}
                </div>,
            )}
            {PrStats(d.samples, days, d.now)}
            {sm.length < 2 ? (
                <div class="card empty-row">The hub samples the fleet every 5 minutes: the graphs over the day fill in from now on.</div>
            ) : (
                <>
                    {Card(
                        { title: 'Sessions', count: 'last 24 hours', id: 'st-sessions' },
                        <div class="box">
                            {LineChart({
                                id: 'sessions', title: 'Sessions working and waiting, last 24 hours', times,
                                series: [{ name: 'Working', slot: 1, values: sm.map((x) => x.working) }, { name: 'Waiting', slot: 2, values: sm.map((x) => x.idle) }],
                                yMax: sessMax, ticks: [0, sessMax / 2, sessMax], fmt: (v) => String(Math.round(v)),
                            })}
                        </div>,
                    )}
                    <div class="two">
                        {Card(
                            { title: 'CPU by machine', count: 'measured, last 24 hours', id: 'st-cpu' },
                            <div class="box">{LineChart({ id: 'cpu', title: 'CPU by machine, last 24 hours', times, series: by('cpu'), yMax: 1, ticks: [0, 0.5, 1], fmt: pct })}</div>,
                        )}
                        {Card(
                            { title: 'Memory by machine', count: 'last 24 hours', id: 'st-mem' },
                            <div class="box">{LineChart({ id: 'mem', title: 'Memory by machine, last 24 hours', times, series: by('mem'), yMax: 1, ticks: [0, 0.5, 1], fmt: pct })}</div>,
                        )}
                    </div>
                </>
            )}
        </>
    );
}

/** The account's cloud sessions; those that wait got no machine yet (Claude runs only so many at once). */
const cloudText = (p: ProfileRow) =>
    (p.cloud || p.cloudWaits ? `, ${p.cloud ?? 0} in the cloud for the whole account` : '') + (p.cloudWaits ? ` (${p.cloudWaits} more wait for a machine)` : '');

const PSTATE: Record<ProfileRow['state'], string> = { ready: 'st-working', limited: 'st-idle', 'logged out': 'st-failed', 'runner down': 'st-failed' };

const Usage = (w: UsageWindow) => {
    const reset = w.resetsAt > 0 && w.resetsAt <= now.value;
    const pct = usagePct(w, now.value);
    return (
        <div key={w.window}>
            {Meter(windowLabel(w.window), pct / 100, w.resetsAt ? `resets ${new Date(w.resetsAt).toLocaleString()}` : '', w.utilization < 0 && !reset ? '?' : '')}
            {!reset && w.resetsAt > 0 && <div class="dim xs right">resets in {ago(now.value, w.resetsAt)}</div>}
        </div>
    );
};

function ProfileBox(p: ProfileRow) {
    const key = `${p.runner}/${p.name}`;
    const twins = p.account ? st.profiles.filter((q) => q.account === p.account && `${q.runner}/${q.name}` !== key) : [];
    return (
        <div key={key} class="box">
            <div class="row-gap wrap">
                <span class="mono strong">{p.name}</span>
                <span class="dim sm">on {p.runner}</span>
                {profileEngine(p) === 'codex' && <span class="tag">Codex</span>}
                {p.plan && <span class="tag">{p.plan}</span>}
                <span class={`chip push ${PSTATE[p.state]}`}>
                    {p.state === 'limited' ? `limited for ${ago(now.value, p.limitedUntil)}` : p.state}
                </span>
            </div>
            <div class="dim sm row-gap wrap">
                {p.account && <span>{p.account}</span>}
                <span>{p.running} on this machine{cloudText(p)}</span>
                {twins.length > 0 && (
                    <span class="row-gap tight" title="These profiles share one subscription's usage">
                        {Icon('link', 13)} same account as {twins.map((q) => q.name).join(', ')}
                    </span>
                )}
                {expiresSoon(p) && <span class="warn">login expires in {ago(now.value, p.loginExpires ?? 0)}</span>}
            </div>
            {p.note && <div class="sm">{p.note}</div>}
            {p.usage.length > 0 ? (
                <div class="meters">{p.usage.map(Usage)}</div>
            ) : (
                p.state !== 'logged out' && <div class="dim sm">{p.usageNote || 'usage unknown'}</div>
            )}
            {p.usageAt > 0 && <div class="dim xs">usage as of {ago(p.usageAt, now.value)} ago</div>}
            {(p.state === 'logged out' || expiresSoon(p)) && p.live && lg.key !== key && (
                <div>
                    <button class="btn sm" onClick={() => signIn(p)} title="Sign this profile in again from here: no browser opens on the runner">
                        Sign in
                    </button>
                </div>
            )}
            {lg.key === key && (
                <div class="signin">
                    {lg.status === 'starting' && <div class="dim">Asking {p.runner} for a sign-in link…</div>}
                    {lg.status === 'open' && lg.deviceCode && (
                        <div class="form">
                            <div>
                                1.{' '}
                                <a href={lg.url} target="_blank" rel="noreferrer">
                                    Open the sign-in link
                                </a>{' '}
                                (any device) and sign in with the ChatGPT account for {p.name}.
                            </div>
                            <div>
                                2. Enter this code there: <span class="mono strong">{lg.deviceCode}</span>
                            </div>
                            <div class="dim sm">Nothing to send back: {p.runner} sees the sign-in finish.</div>
                        </div>
                    )}
                    {lg.status === 'open' && !lg.deviceCode && (
                        <form class="form" onSubmit={sendCode}>
                            <div>
                                1.{' '}
                                <a href={lg.url} target="_blank" rel="noreferrer">
                                    Open the sign-in link
                                </a>{' '}
                                (any device) and sign in as the account for {p.name}.
                            </div>
                            <label class="field">
                                2. Paste the code claude.ai shows
                                <span class="row-gap">
                                    <input class="grow" placeholder="code" model={() => lg.code} />
                                    <button class="btn primary" type="submit">
                                        Send
                                    </button>
                                </span>
                            </label>
                        </form>
                    )}
                    {lg.status === 'code' && <div class="dim">Signing in…</div>}
                    {lg.status === 'done' && <div class="ok">Signed in{lg.note ? ` as ${lg.note}` : ''}.</div>}
                    {lg.status === 'failed' && (
                        <div class="row-gap wrap">
                            <span class="bad">Failed: {lg.note}</span>
                            <button class="btn sm" onClick={() => signIn(p)}>
                                Try again
                            </button>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

// Pull requests, from the hub's webhook: what opened and merged per day, how long merging takes,
// the verdicts, and what is open and due now (and over the day).
function PrStats(sm: StatSample[], days: DayStat[], at: number) {
    if (reposOf('').length === 0) return null;
    const week = days.slice(-7);
    const merged7 = week.reduce((n, x) => n + (x.prMerged ?? 0), 0);
    const openMs7 = week.reduce((n, x) => n + (x.mergedOpenMs ?? 0), 0);
    const verdicts7 = week.reduce((n, x) => n + (x.verdicts ?? 0), 0);
    const approves7 = week.reduce((n, x) => n + (x.approves ?? 0), 0);
    const t = days[days.length - 1];
    const due = st.prs.filter((p) => p.due).length;
    const hours = (ms: number) => (ms >= 48 * HOUR ? `${(ms / (24 * HOUR)).toFixed(1)} days` : `${(ms / HOUR).toFixed(1)} h`);
    const prSm = sm.filter((x) => x.prsOpen !== undefined);
    const top = niceMax(Math.max(1, ...prSm.map((x) => x.prsOpen ?? 0)));
    return (
        <>
            <h2 class="section-title">Pull requests <span class="count">{reposOf('').length > 1 ? `${reposOf('').length} repositories` : st.repo}</span></h2>
            <div class="tiles stat-tiles">
                <div class="tile">
                    <span class="tile-label">Open now</span>
                    <span class="tile-value">{st.prs.length}</span>
                    <span class="tile-sub">{due} due for someone</span>
                </div>
                <div class="tile">
                    <span class="tile-label">Merged today</span>
                    <span class="tile-value">{t?.prMerged ?? 0}</span>
                    <span class="tile-sub">{merged7} in the last 7 days · {t?.prOpened ?? 0} opened today</span>
                </div>
                <div class="tile">
                    <span class="tile-label">Time to merge</span>
                    <span class="tile-value">{merged7 > 0 ? hours(openMs7 / merged7) : '–'}</span>
                    <span class="tile-sub">average, opened to merged, last 7 days</span>
                </div>
                <div class="tile">
                    <span class="tile-label">Verdicts</span>
                    <span class="tile-value">{verdicts7}</span>
                    <span class="tile-sub">{verdicts7 > 0 ? `${Math.round((approves7 / verdicts7) * 100)}% APPROVE, last 7 days` : 'last 7 days'}</span>
                </div>
            </div>
            <div class="two">
                {Card(
                    { title: 'Opened and merged', count: 'per day, last 14 days', id: 'st-prs' },
                    <div class="box">
                        {ColumnChart({
                            id: 'prs', title: 'Pull requests opened and merged per day', labels: days.map((x) => x.day.slice(5)), fmt: (v) => String(Math.round(v)),
                            series: [{ name: 'Opened', slot: 1, values: days.map((x) => x.prOpened ?? 0) }, { name: 'Merged', slot: 3, values: days.map((x) => x.prMerged ?? 0) }],
                            tip: (i) => `${days[i].prClosed ?? 0} closed unmerged · ${days[i].verdicts ?? 0} verdicts`,
                        })}
                    </div>,
                )}
                {Card(
                    { title: 'Open and due', count: 'last 24 hours', id: 'st-prs-open' },
                    <div class="box">
                        {prSm.length < 2 ? (
                            <div class="dim sm">Fills in over the day, a sample every 5 minutes.</div>
                        ) : (
                            LineChart({
                                id: 'prs-open', title: 'Open and due pull requests, last 24 hours', times: prSm.map((x) => x.at), yMax: top, ticks: [0, top / 2, top], fmt: (v) => String(Math.round(v)),
                                series: [{ name: 'Open', slot: 1, values: prSm.map((x) => x.prsOpen ?? 0) }, { name: 'Due', slot: 2, values: prSm.map((x) => x.prsDue ?? 0) }],
                            })
                        )}
                    </div>,
                )}
            </div>
        </>
    );
}
