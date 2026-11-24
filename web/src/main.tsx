import { defineApp, component, computed } from 'sigx';
import { rpc, OPERATOR, MODES, ended, type Agent, type Task, type CrewEvent, type Snapshot, type Runner, type Session, type Line, type ProfileRow, type UsageWindow, type Alert, type MachineStats, type HandoffRecord, type LoginRecord, type PrRow, PR_STATUSES } from './api';
import './style.css';

// ---------- helpers ----------

function ago(ms: number, now: number): string {
    const s = Math.max(0, Math.floor((now - ms) / 1000));
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.floor(s / 60)}m`;
    if (s < 86400) return `${Math.floor(s / 3600)}h`;
    return `${Math.floor(s / 86400)}d`;
}

function liveness(a: Agent, now: number): 'live' | 'quiet' | 'gone' {
    const s = (now - a.lastSeen) / 1000;
    return s < 120 ? 'live' : s < 1800 ? 'quiet' : 'gone';
}

const REF = /#(\d+)/g;

function refsIn(...texts: (string | null | undefined)[]): number[] {
    const out = new Set<number>();
    for (const t of texts) {
        for (const m of (t ?? '').matchAll(REF)) out.add(Number(m[1]));
    }
    return [...out];
}

const OS_LABEL: Record<string, string> = { darwin: 'macOS', linux: 'Linux', win32: 'Windows' };

// ---------- state ----------

const AppView = component(({ signal, onMounted, onUnmounted }) => {
    const st = signal({
        agents: [] as Agent[],
        tasks: [] as Task[],
        events: [] as CrewEvent[],
        repo: '',
        skew: 0, // hub clock minus ours
        connected: false,
        error: '',
        selected: 0, // task id shown in the detail pane
        filter: '' as string, // agent name filter
        runners: [] as Runner[],
        sessions: [] as Session[],
        profiles: [] as ProfileRow[],
        alerts: [] as Alert[],
        handoffs: [] as HandoffRecord[],
        prs: [] as PrRow[],
        prsSyncedAt: 0,
        prsSyncNote: '',
        notify: false, // browser notifications for new alerts
        publicUrl: '',
        session: '', // session id shown in the transcript pane
    });
    const tr = signal({ id: '', lines: [] as Line[], last: 0 });
    const sp = signal({ on: '', dir: '', mode: '', model: '', profile: '', prompt: '' });
    const talk = signal({ text: '' });
    const clock = signal({ now: Date.now() });
    const form = signal({ title: '', body: '', to: '', os: '', tags: '' });
    const msg = signal({ to: 'all', text: '' });

    const now = computed(() => clock.now + st.skew);
    // Task ids are not PR numbers; a "#n" in a task title could be either. Taken as GitHub refs
    // only when a repo is configured.
    const ghUrl = (n: number) => (st.repo ? `https://github.com/${st.repo}/issues/${n}` : '');

    // Latest GitHub line per ref, so an agent's PR shows "PUSH", "MERGED", "QUEUE FAIL"...
    const ghByRef = computed(() => {
        const m = new Map<number, CrewEvent>();
        for (const e of st.events) {
            if (e.kind !== 'gh') continue;
            for (const n of refsIn(e.text)) m.set(n, e);
        }
        return m;
    });

    const agentTasks = (name: string) => st.tasks.filter((t) => t.claimedBy === name && t.status === 'claimed');
    const agentRefs = (a: Agent) =>
        refsIn(a.status, ...agentTasks(a.name).flatMap((t) => [t.title, t.body, ...t.notes.map((n) => n.text)]));

    const visibleTasks = computed(() =>
        st.filter ? st.tasks.filter((t) => t.claimedBy === st.filter || t.from === st.filter || t.to === st.filter) : st.tasks,
    );
    const columns = computed(() => {
        const all = visibleTasks.value;
        const finished = all
            .filter((t) => t.status === 'done' || t.status === 'failed' || t.status === 'cancelled')
            .sort((a, b) => b.updated - a.updated)
            .slice(0, 30);
        return [
            { key: 'open', title: 'Open', tasks: all.filter((t) => t.status === 'open') },
            { key: 'claimed', title: 'In progress', tasks: all.filter((t) => t.status === 'claimed') },
            { key: 'finished', title: 'Finished', tasks: finished },
        ];
    });
    const selectedTask = computed(() => st.tasks.find((t) => t.id === st.selected) ?? null);
    const agents = computed(() => st.agents.filter((a) => a.name !== OPERATOR));

    async function refresh() {
        const s = await rpc<Snapshot>('snapshot');
        st.agents = s.agents;
        st.tasks = s.tasks;
        st.events = s.events;
        st.repo = s.repo;
        st.skew = s.now - Date.now();
        st.runners = s.runners ?? [];
        st.sessions = s.sessions ?? [];
        st.profiles = s.profiles ?? [];
        st.alerts = s.alerts ?? [];
        st.handoffs = s.handoffs ?? [];
        st.prs = s.prs ?? [];
        st.prsSyncedAt = s.prsSyncedAt ?? 0;
        st.prsSyncNote = s.prsSyncNote ?? '';
        st.publicUrl = s.publicUrl ?? '';
        return s.last;
    }

    let stopped = false;
    async function loop() {
        let last = 0;
        while (!stopped) {
            try {
                if (!st.connected) last = await refresh();
                st.connected = true;
                st.error = '';
                const p = await rpc<{ events: CrewEvent[]; last: number }>('feed', { since: last, wait: 25 });
                if (p.events.length > 0) {
                    notifyAlerts(p.events);
                    last = await refresh();
                }
            } catch (e) {
                st.connected = false;
                st.error = (e as Error).message;
                await new Promise((r) => setTimeout(r, 3000));
            }
        }
    }

    // New alerts as browser notifications, when turned on (the page has to be open somewhere).
    function notifyAlerts(evs: CrewEvent[]) {
        if (!st.notify || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
        for (const e of evs) {
            if (e.kind !== 'alert' && e.kind !== 'alert.resolved') continue;
            try {
                new Notification('crew', { body: e.text, tag: `crew-${e.seq}` });
            } catch {
                // not allowed here
            }
        }
    }

    async function toggleNotify() {
        if (st.notify) {
            st.notify = false;
        } else if (typeof Notification !== 'undefined') {
            const p = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
            st.notify = p === 'granted';
        }
        try {
            localStorage.setItem('crew.notify', st.notify ? '1' : '');
        } catch {
            // no storage
        }
    }

    async function act(op: string, args: Record<string, unknown>) {
        try {
            await rpc(op, args);
            st.error = '';
        } catch (e) {
            st.error = (e as Error).message;
        }
    }

    async function post(ev: Event) {
        ev.preventDefault();
        if (!form.title.trim()) return;
        await act('post', {
            title: form.title,
            body: form.body,
            to: form.to,
            os: form.os,
            tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
        });
        form.$set({ title: '', body: '', to: form.to, os: form.os, tags: form.tags });
    }

    async function send(ev: Event) {
        ev.preventDefault();
        if (!msg.text.trim()) return;
        await act('send', { to: msg.to, text: msg.text });
        msg.text = '';
    }

    // The selected session's transcript: new lines every 1.5 s while it runs.
    async function follow() {
        const id = st.session;
        if (!id) return;
        if (tr.id !== id) tr.$set({ id, lines: [], last: 0 });
        try {
            const s = await rpc<Session>('session', { session: id, since: tr.last });
            if (tr.id !== id) return;
            if (s.lines.length > 0) {
                tr.lines = [...tr.lines, ...s.lines].slice(-400);
                tr.last = s.lines[s.lines.length - 1].n;
            }
        } catch (e) {
            st.error = (e as Error).message;
        }
    }

    function pickSession(id: string) {
        st.session = st.session === id ? '' : id;
        tr.$set({ id: '', lines: [], last: 0 });
        follow();
    }

    // Signing a profile in again from here: the runner gets a link without opening a browser,
    // you open it (any device), sign in, and paste the code claude.ai shows.
    const lg = signal({ key: '', id: '', url: '', status: '', note: '', code: '' });

    async function pollLogin(id: string, from: string, secs: number) {
        for (let i = 0; i < secs; i++) {
            const l = await rpc<LoginRecord>('login', { session: id });
            lg.status = l.status;
            lg.url = l.url;
            lg.note = l.note;
            if (l.status !== from) return;
            await new Promise((r) => setTimeout(r, 1000));
        }
    }

    async function signIn(p: ProfileRow) {
        try {
            const l = await rpc<LoginRecord>('profile-login', { on: p.runner, profile: p.name });
            lg.key = `${p.runner}/${p.name}`;
            lg.id = l.id;
            lg.url = '';
            lg.status = l.status;
            lg.note = '';
            lg.code = '';
            await pollLogin(l.id, 'starting', 60);
            st.error = '';
        } catch (e) {
            st.error = (e as Error).message;
        }
    }

    async function sendCode(ev: Event) {
        ev.preventDefault();
        try {
            await rpc('login-code', { session: lg.id, text: lg.code });
            await pollLogin(lg.id, 'code', 90);
            await refresh();
            st.error = '';
        } catch (e) {
            st.error = (e as Error).message;
        }
    }

    function expiresSoon(p: ProfileRow): boolean {
        const at = p.loginExpires ?? 0;
        return p.state !== 'logged out' && at > 0 && at - now.value < 7 * 86400000;
    }

    async function checkUsage() {
        await act('probe-usage', {});
        // The runners answer within a few seconds each; the next snapshots show it.
        for (let i = 0; i < 12; i++) {
            await new Promise((r) => setTimeout(r, 2500));
            await refresh();
        }
    }

    // five_hour → 5h, seven_day → week, seven_day_opus → week opus, extra_usage → extra.
    const windowLabel = (w: string) =>
        w === 'five_hour' ? '5h' : w === 'extra_usage' ? 'extra' : w.startsWith('seven_day') ? `week${w.slice(9).replace(/_/g, ' ')}` : w.replace(/_/g, ' ');

    const Usage = (w: UsageWindow) => {
        const reset = w.resetsAt > 0 && w.resetsAt <= now.value;
        const pct = reset ? 0 : Math.max(0, Math.round(w.utilization * 100));
        return (
            <div key={w.window} title={w.resetsAt ? `resets ${new Date(w.resetsAt).toLocaleString()}` : ''}>
                <div class="usage">
                    <span class="usage-label">{windowLabel(w.window)}</span>
                    <span class="usage-bar">
                        <span class={`usage-fill ${pct >= 90 ? 'hot' : pct >= 70 ? 'warm' : ''}`} style={`width:${pct}%`} />
                    </span>
                    <span class="usage-pct">{w.utilization < 0 && !reset ? '?' : `${pct}%`}</span>
                </div>
                {!reset && w.resetsAt > 0 && <div class="dim usage-reset">resets in {ago(now.value, w.resetsAt)}</div>}
            </div>
        );
    };

    const Bar = (label: string, frac: number, title = '') => {
        const pct = Math.max(0, Math.min(100, Math.round(frac * 100)));
        return (
            <div class="usage" title={title}>
                <span class="usage-label">{label}</span>
                <span class="usage-bar">
                    <span class={`usage-fill ${pct >= 90 ? 'hot' : pct >= 70 ? 'warm' : ''}`} style={`width:${pct}%`} />
                </span>
                <span class="usage-pct">{pct}%</span>
            </div>
        );
    };

    const gb = (b: number) => `${(b / 1073741824).toFixed(1)}G`;

    const Machine = (name: string, m: MachineStats) => {
        const stale = now.value - m.at > 120000;
        const cpu = m.load1 >= 0 ? m.load1 / Math.max(1, m.cores) : m.cpu;
        return (
            <tr key={name} class={stale ? 'pr-runner-down' : m.room === 0 ? 'pr-limited' : 'pr-ready'}>
                <td>
                    <b>{name}</b>
                    <div class="dim">{m.cores} cores</div>
                    <span class="status">{stale ? 'stale' : m.room === 0 ? 'full' : m.room >= 0 ? `room ~${m.room}` : 'room ?'}</span>
                </td>
                <td class="usage-cell">
                    {cpu >= 0 && Bar('cpu', cpu, m.load1 >= 0 ? `load ${m.load1.toFixed(1)}` : '')}
                    {m.memTotal > 0 && Bar('mem', 1 - m.memAvail / m.memTotal, `${gb(m.memAvail)} free of ${gb(m.memTotal)}`)}
                    {m.diskTotal > 0 && Bar('disk', 1 - m.diskAvail / m.diskTotal, `${gb(m.diskAvail)} free`)}
                </td>
                <td class="dim">
                    {m.sessions} session(s)
                    {m.sessionsRss > 0 && <div>{gb(m.sessionsRss)}</div>}
                    {m.maxSessions > 0 && <div>max {m.maxSessions}</div>}
                </td>
            </tr>
        );
    };

    async function spawnSession(ev: Event) {
        ev.preventDefault();
        if (!sp.prompt.trim()) return;
        try {
            const s = await rpc<Session>('spawn', { on: sp.on, dir: sp.dir, mode: sp.mode, model: sp.model, profile: sp.profile, text: sp.prompt });
            sp.prompt = '';
            st.error = '';
            await refresh();
            pickSession(s.id);
        } catch (e) {
            st.error = (e as Error).message;
        }
    }

    async function sayToSession(ev: Event) {
        ev.preventDefault();
        if (!talk.text.trim() || !st.session) return;
        await act('say', { session: st.session, text: talk.text });
        talk.text = '';
        follow();
    }

    let tick: ReturnType<typeof setInterval> | undefined;
    let tail: ReturnType<typeof setInterval> | undefined;
    onMounted(() => {
        try {
            st.notify = localStorage.getItem('crew.notify') === '1' && typeof Notification !== 'undefined' && Notification.permission === 'granted';
        } catch {
            // no storage
        }
        loop();
        tick = setInterval(() => (clock.now = Date.now()), 5000);
        tail = setInterval(() => {
            const s = st.sessions.find((x) => x.id === st.session);
            if (s && (!ended(s) || tr.id !== s.id)) follow();
        }, 1500);
    });
    onUnmounted(() => {
        stopped = true;
        clearInterval(tick);
        clearInterval(tail);
    });

    // ---------- pieces ----------

    const Ref = (n: number) => {
        const g = ghByRef.value.get(n);
        const label = g ? g.text.split('#')[0].trim() : ''; // NEW PR, PUSH, MERGED, QUEUE FAIL…
        const url = ghUrl(n);
        return (
            <a key={n} class={`ref ${g ? 'ref-gh' : ''}`} href={url || undefined} target="_blank" rel="noreferrer" title={g?.text ?? ''}>
                #{n}
                {label && <span class="ref-state">{label}</span>}
            </a>
        );
    };

    const TaskCard = (t: Task) => (
        <button
            key={t.id}
            class={`task task-${t.status} ${st.selected === t.id ? 'sel' : ''}`}
            onClick={() => (st.selected = st.selected === t.id ? 0 : t.id)}
        >
            <div class="task-top">
                <span class="tid">#{t.id}</span>
                <span class="ttitle">{t.title}</span>
            </div>
            <div class="task-meta">
                <span>{t.from}</span>
                {t.claimedBy && <span>→ {t.claimedBy}</span>}
                {t.to && !t.claimedBy && <span>for {t.to}</span>}
                {t.os && <span class="pill">{OS_LABEL[t.os] ?? t.os}</span>}
                {t.tags.map((g) => (
                    <span key={g} class="pill">{g}</span>
                ))}
                {t.notes.length > 0 && <span>{t.notes.length} notes</span>}
                <span class="dim">{ago(t.updated, now.value)}</span>
            </div>
        </button>
    );

    const Detail = () => {
        const t = selectedTask.value;
        if (!t) return <div class="detail empty">Select a task to see its notes, result and controls.</div>;
        const live = t.status === 'open' || t.status === 'claimed';
        return (
            <div class="detail">
                <div class="detail-head">
                    <h3>
                        #{t.id} {t.title}
                    </h3>
                    <span class={`status s-${t.status}`}>{t.status}</span>
                </div>
                <div class="task-meta">
                    <span>from {t.from}</span>
                    {t.claimedBy && <span>held by {t.claimedBy}</span>}
                    <span class="dim">created {ago(t.created, now.value)} ago</span>
                    {refsIn(t.title, t.body).map(Ref)}
                </div>
                {t.body && <pre class="body">{t.body}</pre>}
                {t.notes.length > 0 && (
                    <ul class="notes">
                        {t.notes.map((n, i) => (
                            <li key={i}>
                                <b>{n.by}</b> <span class="dim">{ago(n.at, now.value)}</span> {n.text}
                            </li>
                        ))}
                    </ul>
                )}
                {t.result != null && <pre class={`body result r-${t.status}`}>{t.result || '(no result text)'}</pre>}
                {live && (
                    <div class="controls">
                        <label>
                            Assign to{' '}
                            <select onChange={(e: Event) => act('assign', { id: t.id, to: (e.target as HTMLSelectElement).value })}>
                                <option value="" selected={t.to == null}>anyone matching</option>
                                {agents.value.map((a) => (
                                    <option key={a.name} value={a.name} selected={t.to === a.name}>
                                        {a.name}
                                    </option>
                                ))}
                            </select>
                        </label>
                        {t.status === 'claimed' && (
                            <button class="btn" onClick={() => act('unclaim', { id: t.id, text: 'handed back by operator' })}>
                                Hand back
                            </button>
                        )}
                        <button class="btn" onClick={() => act('note', { id: t.id, text: prompt('Note to the task') ?? '' })}>
                            Note
                        </button>
                        <button class="btn danger" onClick={() => confirm(`Cancel #${t.id}?`) && act('cancel', { id: t.id, text: 'cancelled by operator' })}>
                            Cancel
                        </button>
                    </div>
                )}
            </div>
        );
    };

    const activeAlerts = computed(() =>
        st.alerts.filter((a) => a.resolvedAt === 0).sort((a, b) => (b.severity === 'critical' ? 2 : b.severity === 'warning' ? 1 : 0) - (a.severity === 'critical' ? 2 : a.severity === 'warning' ? 1 : 0)),
    );
    const liveRunners = computed(() => st.runners.filter((r) => now.value - r.lastSeen < 90000));
    const shownSessions = computed(() =>
        [...st.sessions].sort((a, b) => Number(ended(a)) - Number(ended(b)) || b.updated - a.updated).slice(0, 40),
    );
    const selectedSession = computed(() => st.sessions.find((s) => s.id === st.session) ?? null);
    // The profiles the chosen runner offers (one per Claude subscription on that machine).
    const spawnProfiles = computed(() => {
        const r = sp.on ? st.runners.find((x) => x.name === sp.on) : liveRunners.value.length === 1 ? liveRunners.value[0] : undefined;
        return st.profiles.filter((p) => !r || p.runner === r.name);
    });

    const Sessions = () => {
        const cur = selectedSession.value;
        return (
            <section class="sessions">
                <div class="sess-list">
                    <h2>
                        Sessions <span class="dim">{liveRunners.value.length} runners</span>
                    </h2>
                    {st.runners.length === 0 && <p class="dim">No runners. On a machine: crew runner --root ~/code</p>}
                    {shownSessions.value.map((s) => (
                        <button key={s.id} class={`task sess s-${s.status} ${st.session === s.id ? 'sel' : ''}`} onClick={() => pickSession(s.id)}>
                            <div class="task-top">
                                <span class="tid">{s.id}</span>
                                <span class="ttitle">{s.title}</span>
                            </div>
                            <div class="task-meta">
                                <span class={`status s-${s.status}`}>{s.status}</span>
                                <span>{s.runner}</span>
                                <span>by {s.by}</span>
                                <span class="pill">{s.mode}</span>
                                {s.profile && <span class="pill">{s.profile}</span>}
                                {s.cost > 0 && <span>${s.cost.toFixed(2)}</span>}
                                <span class="dim">{s.status === 'working' ? `turn ${s.turns + 1} running` : `${s.turns} turns`} · {s.steps ?? 0} steps</span>
                                <span class="dim">{ago(s.updated, now.value)}</span>
                            </div>
                        </button>
                    ))}
                    {st.runners.some((r) => r.machine) && <h2>Machines</h2>}
                    {st.runners.some((r) => r.machine) && (
                        <table class="profiles">
                            <tbody>
                                {st.runners.filter((r) => r.machine).map((r) => Machine(r.name, r.machine as MachineStats))}
                            </tbody>
                        </table>
                    )}
                    {st.prs.length > 0 && (
                        <div class="row">
                            <h2>Pull requests <span class="dim">{st.prs.length} open, {st.prs.filter((p) => p.due).length} due</span></h2>
                            <span class="dim right">
                                {st.prsSyncedAt > 0 ? `read from GitHub ${ago(st.prsSyncedAt, now.value)} ago` : 'from webhooks'}
                                {st.prsSyncNote && ` · ${st.prsSyncNote}`}
                            </span>
                        </div>
                    )}
                    {st.prs.length > 0 && (
                        <div class="prboard">
                            {PR_STATUSES.map((status) => (
                                <div key={status} class="prcol">
                                    <div class="prhead">
                                        {status} <span class="dim">{st.prs.filter((p) => p.status === status).length}</span>
                                    </div>
                                    {st.prs
                                        .filter((p) => p.status === status)
                                        .sort((a, b) => a.since - b.since)
                                        .map((p) => (
                                            <div key={p.number} class={`pr ${p.due && now.value - p.since > 24 * 3600000 ? 'late' : ''}`}>
                                                <a href={ghUrl(p.number)} target="_blank" rel="noreferrer">#{p.number}</a>{' '}
                                                <span class="age">{ago(p.since, now.value)}</span> {p.title}
                                                {p.mark && <div class="pill">{p.mark}</div>}
                                            </div>
                                        ))}
                                </div>
                            ))}
                        </div>
                    )}
                    {st.profiles.length > 0 && (
                        <div class="row">
                            <h2>Profiles</h2>
                            <button class="btn right" onClick={checkUsage} title="Asks each profile whether it is signed in and how much usage is left (free, no model call)">
                                Check usage
                            </button>
                        </div>
                    )}
                    {st.profiles.length > 0 && (
                        <table class="profiles">
                            <tbody>
                                {st.profiles.map((p) => (
                                    <tr key={`${p.runner}/${p.name}`} class={`pr-${p.state.replace(' ', '-')}`}>
                                        <td>
                                            <b>{p.name}</b> <span class="dim">on {p.runner}</span>
                                            {p.plan && <span class="pill">{p.plan}</span>}
                                            {p.note && <div class="note">{p.note}</div>}
                                        </td>
                                        <td>
                                            <span class="status">
                                                {p.state === 'limited' ? `limited for ${ago(now.value, p.limitedUntil)}` : p.state}
                                            </span>
                                            <div class="dim">{p.account}</div>
                                            <div class="dim">{p.running} running</div>
                                            {expiresSoon(p) && <div class="dim">login expires in {ago(now.value, p.loginExpires ?? 0)}</div>}
                                            {(p.state === 'logged out' || expiresSoon(p)) && p.live && lg.key !== `${p.runner}/${p.name}` && (
                                                <button class="btn" onClick={() => signIn(p)} title="Sign this profile in again from here: no browser opens on the runner">
                                                    Sign in
                                                </button>
                                            )}
                                            {lg.key === `${p.runner}/${p.name}` && (
                                                <div class="signin">
                                                    {lg.status === 'starting' && <div class="dim">asking {p.runner} for a sign-in link…</div>}
                                                    {lg.status === 'open' && (
                                                        <form onSubmit={sendCode}>
                                                            <div>
                                                                1. <a href={lg.url} target="_blank" rel="noreferrer">Open the sign-in link</a> (any device) and sign in as the account for {p.name}.
                                                            </div>
                                                            <div>2. Paste the code claude.ai shows:</div>
                                                            <input placeholder="code" model={() => lg.code} />
                                                            <button class="btn" type="submit">Send</button>
                                                        </form>
                                                    )}
                                                    {lg.status === 'code' && <div class="dim">signing in…</div>}
                                                    {lg.status === 'done' && <div>signed in{lg.note ? ` as ${lg.note}` : ''}</div>}
                                                    {lg.status === 'failed' && (
                                                        <div>
                                                            failed: {lg.note}{' '}
                                                            <button class="btn" onClick={() => signIn(p)}>Try again</button>
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </td>
                                        <td class="usage-cell">
                                            {p.usage.length === 0 ? (
                                                <span class="dim">{p.state === 'logged out' ? '' : p.usageNote || 'usage unknown'}</span>
                                            ) : (
                                                p.usage.map(Usage)
                                            )}
                                            {p.usageAt > 0 && <div class="dim">as of {ago(p.usageAt, now.value)} ago</div>}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )}
                    <form class="compose" onSubmit={spawnSession}>
                        <h2>Start a session</h2>
                        <div class="row">
                            <select model={() => sp.on}>
                                <option value="">{liveRunners.value.length === 1 ? liveRunners.value[0].name : 'runner…'}</option>
                                {st.runners.map((r) => (
                                    <option key={r.name} value={r.name}>{r.name} ({OS_LABEL[r.os] ?? r.os})</option>
                                ))}
                            </select>
                            <select model={() => sp.mode} title="Permission mode">
                                <option value="">bypassPermissions (default)</option>
                                {MODES.filter((m) => m !== 'bypassPermissions').map((m) => (
                                    <option key={m} value={m}>{m}</option>
                                ))}
                            </select>
                            <select model={() => sp.profile} title="Claude Code profile (subscription)">
                                <option value="">runner's default profile</option>
                                <option value="any">any ready profile (most usage left)</option>
                                {spawnProfiles.value.map((p) => (
                                    <option key={`${p.runner}/${p.name}`} value={p.name} disabled={p.state !== 'ready'}>
                                        {p.name} ({p.state === 'ready' ? `${p.used >= 0 ? `${Math.round(p.used * 100)}% used, ` : ''}${p.running} running` : p.state})
                                    </option>
                                ))}
                            </select>
                        </div>
                        <input placeholder="Directory (default: the runner's first root)" model={() => sp.dir} />
                        <input placeholder="Model (optional)" model={() => sp.model} />
                        <textarea rows={4} placeholder="What should the session do?" model={() => sp.prompt} />
                        <button class="btn primary" type="submit">Start</button>
                    </form>
                </div>
                <div class="sess-view">
                    {!cur && <div class="detail empty">Select a session to follow it, talk to it, or stop it.</div>}
                    {cur && (
                        <div class="detail">
                            <div class="detail-head">
                                <h3>
                                    {cur.id} {cur.title}
                                </h3>
                                <span class={`status s-${cur.status}`}>{cur.status}</span>
                            </div>
                            <div class="task-meta">
                                <span>on {cur.runner}</span>
                                <span>crew name {cur.agent}</span>
                                <span>by {cur.by}</span>
                                <span class="pill">{cur.mode}</span>
                                {cur.profile && <span class="pill">profile {cur.profile}</span>}
                                {cur.model && <span class="pill">{cur.model}</span>}
                                <span class="dim">{cur.dir}</span>
                                {cur.exit && <span class="err">{cur.exit}</span>}
                                {cur.continues && (
                                    <a href="#" onClick={(e: Event) => { e.preventDefault(); pickSession(cur.continues as string); }}>
                                        continues {cur.continues}
                                    </a>
                                )}
                                {(cur.relievedAt ?? 0) > 0 && !ended(cur) && <span class="pill">winding down</span>}
                            </div>
                            {st.handoffs.filter((h) => h.toSession === cur.id).map((h) => (
                                <details key={h.id} class="handoff">
                                    <summary>
                                        Handoff #{h.id} from {h.from}{h.auto ? ` (${h.auto})` : ''}: {h.tasks.length} task(s), {h.sessions.length} session(s)
                                    </summary>
                                    <pre class="body">{h.notes}</pre>
                                </details>
                            ))}
                            <ol class="transcript">
                                {tr.lines.map((l) => (
                                    <li key={l.n} class={`ln ln-${l.kind}`}>
                                        <span class="ln-kind">{l.kind}</span>
                                        <span class="ln-text">{l.text}</span>
                                    </li>
                                ))}
                            </ol>
                            <form class="row" onSubmit={sayToSession}>
                                <input placeholder={ended(cur) ? 'Say something to resume it' : 'Next message'} model={() => talk.text} />
                                <button class="btn" type="submit">Send</button>
                            </form>
                            <div class="controls">
                                {!ended(cur) && (
                                    <button class="btn" onClick={() => act('interrupt', { session: cur.id })}>
                                        Interrupt
                                    </button>
                                )}
                                {!ended(cur) && (
                                    <button class="btn danger" onClick={() => confirm(`Stop ${cur.id}?`) && act('stop', { session: cur.id })}>
                                        Stop
                                    </button>
                                )}
                                <button class="btn" title="Ask it to wind down: commit, write notes, hand over to a fresh session on another subscription" onClick={() => act('relieve', { session: cur.id })}>
                                    Relieve
                                </button>
                                <button class="btn" title="Hand over for it now, from its transcript (it is at its limit, stuck or gone)" onClick={() => confirm(`Hand ${cur.id} over now, from its transcript?`) && act('relieve', { session: cur.id, force: true }).then(refresh)}>
                                    Hand over now
                                </button>
                                {!ended(cur) && (
                                    <button class="btn danger" title="End it now, mid-step" onClick={() => confirm(`Kill ${cur.id} now?`) && act('kill', { session: cur.id })}>
                                        Kill
                                    </button>
                                )}
                            </div>
                        </div>
                    )}
                </div>
            </section>
        );
    };

    // ---------- page ----------

    return () => (
        <div class="page">
            <header class="bar">
                <h1>crew</h1>
                <span class={`conn ${st.connected ? 'on' : 'off'}`}>{st.connected ? 'live' : 'reconnecting'}</span>
                <span class="dim">
                    {agents.value.filter((a) => liveness(a, now.value) === 'live').length} live agents ·{' '}
                    {st.tasks.filter((t) => t.status === 'open').length} open ·{' '}
                    {st.tasks.filter((t) => t.status === 'claimed').length} in progress
                </span>
                {st.repo && <span class="dim">{st.repo}</span>}
                {st.publicUrl && (
                    <a class="dim" href={st.publicUrl} target="_blank" rel="noreferrer" title="The hub through its Cloudflare tunnel">
                        {st.publicUrl.replace('https://', '')}
                    </a>
                )}
                {st.error && <span class="err">{st.error}</span>}
                <button class="btn right" onClick={toggleNotify} title="Browser notifications for new alerts">
                    {st.notify ? 'Notifications on' : 'Notify me'}
                </button>
            </header>
            {activeAlerts.value.length > 0 && (
                <div class="alerts">
                    {activeAlerts.value.map((a) => (
                        <div key={a.id} class={`alert al-${a.severity} ${a.acked ? 'acked' : ''}`}>
                            <b>{a.title}</b> <span>{a.text}</span>
                            <span class="dim"> · {ago(a.firstAt, now.value)}</span>
                            {!a.acked && (
                                <button class="btn" onClick={() => act('alert-ack', { id: a.id }).then(refresh)} title="Quiet until it resolves or gets worse">
                                    Ack
                                </button>
                            )}
                        </div>
                    ))}
                </div>
            )}

            <main class="grid">
                <section class="agents">
                    <h2>Agents</h2>
                    {agents.value.length === 0 && <p class="dim">Nobody yet. In a session: crew join &lt;name&gt; --tags …</p>}
                    {agents.value.map((a) => (
                        <div
                            key={a.name}
                            class={`agent ${liveness(a, now.value)} ${st.filter === a.name ? 'sel' : ''}`}
                            onClick={() => (st.filter = st.filter === a.name ? '' : a.name)}
                        >
                            <div class="agent-top">
                                <span class="dot" />
                                <b>{a.name}</b>
                                <span class="pill">{OS_LABEL[a.os] ?? a.os}</span>
                                {a.profile && a.profile !== 'default' && <span class="pill">{a.profile}</span>}
                                {a.link && (
                                    <a class="pill" href={a.link} target="_blank" rel="noreferrer" title="Open this cloud session on claude.ai" onClick={(e: Event) => e.stopPropagation()}>
                                        cloud ↗
                                    </a>
                                )}
                                <span class="dim right">{ago(a.lastSeen, now.value)}</span>
                            </div>
                            <div class="agent-status">{a.status || <span class="dim">idle</span>}</div>
                            {agentTasks(a.name).map((t) => (
                                <div key={t.id} class="agent-task" onClick={(e: Event) => { e.stopPropagation(); st.selected = t.id; }}>
                                    #{t.id} {t.title}
                                </div>
                            ))}
                            <div class="refs">{agentRefs(a).map(Ref)}</div>
                            <div class="task-meta">
                                {a.tags.map((g) => (
                                    <span key={g} class="pill">{g}</span>
                                ))}
                                <span class="dim">{a.host}</span>
                            </div>
                        </div>
                    ))}
                </section>

                <section class="board">
                    <div class="cols">
                        {columns.value.map((c) => (
                            <div key={c.key} class="col">
                                <h2>
                                    {c.title} <span class="dim">{c.tasks.length}</span>
                                </h2>
                                {c.tasks.map(TaskCard)}
                            </div>
                        ))}
                    </div>
                    {st.filter && (
                        <p class="dim">
                            Showing {st.filter}'s tasks. <a href="#" onClick={(e: Event) => { e.preventDefault(); st.filter = ''; }}>Show all</a>
                        </p>
                    )}
                    <Detail />
                </section>

                <section class="side">
                    <form class="compose" onSubmit={post}>
                        <h2>New task</h2>
                        <input placeholder="Title (e.g. Fix #2041 on Windows)" model={() => form.title} />
                        <textarea rows={4} placeholder="Brief: goal, what's ruled out, files, done when…" model={() => form.body} />
                        <div class="row">
                            <select model={() => form.to}>
                                <option value="">anyone</option>
                                {agents.value.map((a) => (
                                    <option key={a.name} value={a.name}>{a.name}</option>
                                ))}
                            </select>
                            <select model={() => form.os}>
                                <option value="">any OS</option>
                                <option value="darwin">macOS</option>
                                <option value="linux">Linux</option>
                                <option value="win32">Windows</option>
                            </select>
                            <input placeholder="tags" model={() => form.tags} />
                        </div>
                        <button class="btn primary" type="submit">Post</button>
                    </form>

                    <form class="compose" onSubmit={send}>
                        <h2>Message</h2>
                        <div class="row">
                            <select model={() => msg.to}>
                                <option value="all">everyone</option>
                                {agents.value.map((a) => (
                                    <option key={a.name} value={a.name}>{a.name}</option>
                                ))}
                            </select>
                            <input placeholder="Say something" model={() => msg.text} />
                            <button class="btn" type="submit">Send</button>
                        </div>
                    </form>

                    <h2>Activity</h2>
                    <ol class="feed">
                        {[...st.events].reverse().slice(0, 150).map((e) => (
                            <li key={e.seq} class={`ev ev-${e.kind.replace('.', '-')}`}>
                                <span class="dim">{ago(e.at, now.value)}</span>{' '}
                                {e.kind === 'gh' ? (
                                    <span>
                                        <b>GitHub</b> {e.text} {refsIn(e.text).map(Ref)}
                                    </span>
                                ) : (
                                    <span>
                                        <b>{e.from}</b> {e.kind.replace('task.', '')}
                                        {e.task > 0 && (
                                            <a href="#" onClick={(ev: Event) => { ev.preventDefault(); st.selected = e.task; }}>
                                                {' '}#{e.task}
                                            </a>
                                        )}
                                        {e.to && <span class="dim"> → {e.to}</span>}: {e.text.split('\n')[0]}
                                    </span>
                                )}
                            </li>
                        ))}
                    </ol>
                </section>
            </main>
            <Sessions />
        </div>
    );
});

defineApp(<AppView />).mount('#app');
