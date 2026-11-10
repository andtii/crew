import { defineApp, component, computed } from 'sigx';
import { rpc, OPERATOR, type Agent, type Task, type CrewEvent, type Snapshot } from './api';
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
    });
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
                if (p.events.length > 0) last = await refresh();
            } catch (e) {
                st.connected = false;
                st.error = (e as Error).message;
                await new Promise((r) => setTimeout(r, 3000));
            }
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

    let tick: ReturnType<typeof setInterval> | undefined;
    onMounted(() => {
        loop();
        tick = setInterval(() => (clock.now = Date.now()), 5000);
    });
    onUnmounted(() => {
        stopped = true;
        clearInterval(tick);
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
                {st.error && <span class="err">{st.error}</span>}
            </header>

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
        </div>
    );
});

defineApp(<AppView />).mount('#app');
