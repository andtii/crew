// Who can work (agents), where (runners and their machines), on which account (profiles).

import type { Runner, ProfileRow, UsageWindow } from '../api';
import { st, ui, msg, lg, now, agents, agentTasks, liveRunners, checking, send, signIn, sendCode, expiresSoon, checkUsage, go } from '../store';
import { ago, liveness, LIVENESS_TEXT, refsIn, osLabel, gb, windowLabel, usagePct } from '../util';
import { Icon, Ref, Meter, Card, Header } from '../ui';
import { Updates, RunnerUpdate } from './updates';

export function Fleet() {
    const list = [...agents.value].sort((a, b) => b.lastSeen - a.lastSeen);
    const live = list.filter((a) => liveness(a, now.value) === 'live').length;
    const lapsed = list.filter((a) => liveness(a, now.value) === 'lapsed').length;
    const ready = st.profiles.filter((p) => p.state === 'ready').length;

    return (
        <div class="stack">
            {Header('Fleet', 'Who can work (agents), where (runners) and on which account (profiles).')}

            <form class="card compose-bar" onSubmit={send}>
                <span class="strong">Message</span>
                <label>
                    <span class="sr-only">To</span>
                    <select model={() => msg.to}>
                        <option value="all">Everyone</option>
                        {list.map((a) => (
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

            {Card(
                {
                    title: 'Agents',
                    count: `${list.length} · ${live} live${lapsed > 0 ? ` · ${lapsed} watch${lapsed === 1 ? '' : 'es'} stopped` : ''}`,
                    id: 'fl-agents',
                    right: (
                        <span class="legend hide-sm">
                            <span><span class="dot live" />Live</span>
                            <span><span class="dot lapsed" />Watch stopped</span>
                            <span><span class="dot quiet" />Quiet</span>
                            <span><span class="dot gone" />Gone</span>
                        </span>
                    ),
                },
                list.length === 0 ? (
                    <div class="empty-row">Nobody yet. In a session: crew join &lt;name&gt; --tags …</div>
                ) : (
                    <div class="agents">
                        <div class="agent-row agent-headrow" aria-hidden="true">
                            <span>Agent</span>
                            <span>Runs on</span>
                            <span>Doing</span>
                            <span>Tags</span>
                            <span class="right">Seen</span>
                        </div>
                        {list.map((a) => {
                            const lv = liveness(a, now.value);
                            const tasks = agentTasks(a.name);
                            const refs = refsIn(a.status, ...tasks.flatMap((t) => [t.title, t.body, ...t.notes.map((n) => n.text)]));
                            return (
                                <div key={a.name} class={`agent-row ${lv}`}>
                                    <span class="agent-name">
                                        <span class={`dot ${lv}`} title={LIVENESS_TEXT[lv]} />
                                        <span class="mono strong">{a.name}</span>
                                        {a.link && (
                                            <a class="tag" href={a.link} target="_blank" rel="noreferrer" title="Open this cloud session on claude.ai">
                                                cloud {Icon('external', 11)}
                                            </a>
                                        )}
                                    </span>
                                    <span class="sm">
                                        {osLabel(a.os)} <span class="dim">· {a.host}</span>
                                        {a.profile && a.profile !== 'default' && <span class="dim"> · {a.profile}</span>}
                                    </span>
                                    <span class="agent-doing">
                                        <span class="sm">{a.status || <span class="dim">idle</span>}</span>
                                        {tasks.map((t) => (
                                            <a
                                                key={t.id}
                                                class="agent-task"
                                                href={`#/tasks/${t.id}`}
                                                onClick={(e: Event) => { e.preventDefault(); go('tasks', String(t.id)); }}
                                            >
                                                #{t.id} {t.title}
                                            </a>
                                        ))}
                                        {refs.length > 0 && <span class="refs">{refs.map(Ref)}</span>}
                                    </span>
                                    <span class="tags">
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
                                        <a
                                            class="sm"
                                            href="#/tasks"
                                            onClick={(e: Event) => { e.preventDefault(); ui.filter = a.name; go('tasks'); }}
                                        >
                                            Tasks
                                        </a>
                                    </span>
                                </div>
                            );
                        })}
                    </div>
                ),
            )}

            <div class="two">
                {Card(
                    { title: 'Runners', count: `${st.runners.length} · ${liveRunners.value.length} up`, id: 'fl-runners' },
                    st.runners.length === 0 ? (
                        <div class="empty-row">No runners. On a machine: crew runner --root ~/code</div>
                    ) : (
                        <div>{st.runners.map(RunnerBox)}</div>
                    ),
                )}

                {Card(
                    {
                        title: 'Profiles',
                        count: st.profiles.length > 0 ? `${st.profiles.length} · ${ready} ready` : '',
                        id: 'fl-profiles',
                        right: st.profiles.length > 0 && (
                            <button class="btn sm" onClick={checkUsage} disabled={checking.on} title="Asks each profile whether it is signed in and how much usage is left (free, no model call)">
                                {checking.on ? 'Checking…' : 'Check usage'}
                            </button>
                        ),
                    },
                    st.profiles.length === 0 ? <div class="empty-row">No profiles reported yet.</div> : <div>{st.profiles.map(ProfileBox)}</div>,
                )}
            </div>

            {Updates()}
        </div>
    );
}

function RunnerBox(r: Runner) {
    const up = now.value - r.lastSeen < 90000;
    const m = r.machine;
    const stale = m ? now.value - m.at > 120000 : false;
    // Measured CPU (top, /proc/stat, Windows' own), not the load average, which also counts what
    // waits for a core and so reads 100% whenever more runs than there are cores.
    const cpu = m ? (m.cpu >= 0 ? m.cpu : m.load1 >= 0 ? m.load1 / Math.max(1, m.cores) : -1) : -1;
    return (
        <div key={r.name} class="box">
            <div class="row-gap wrap">
                <span class="mono strong">{r.name}</span>
                <span class="dim sm">
                    {osLabel(r.os)}
                    {m ? ` · ${m.cores} cores` : ''}
                    {r.host && r.host !== r.name ? ` · ${r.host}` : ''}
                </span>
                <span class="push">
                    {!up ? (
                        <span class="chip st-failed">down · {ago(r.lastSeen, now.value)}</span>
                    ) : stale ? (
                        <span class="chip st-failed">stale report</span>
                    ) : m && m.room === 0 ? (
                        <span class="chip st-idle">full</span>
                    ) : (
                        <span class="chip st-working">{m && m.room > 0 ? `room for ~${m.room}` : 'up'}</span>
                    )}
                </span>
            </div>
            {m && (
                <div class="meters">
                    {cpu >= 0 && Meter('CPU', cpu, m.load1 >= 0 ? `load ${m.load1.toFixed(1)} on ${m.cores} cores` : '')}
                    {m.memTotal > 0 && Meter('Memory', 1 - m.memAvail / m.memTotal, `${gb(m.memAvail)} free of ${gb(m.memTotal)}`)}
                    {m.diskTotal > 0 && Meter('Disk', 1 - m.diskAvail / m.diskTotal, `${gb(m.diskAvail)} free`)}
                </div>
            )}
            <div class="box-foot dim sm">
                {m && m.load1 >= 0 && <span>Load {m.load1.toFixed(1)} on {m.cores} cores</span>}
                {m && (
                    <span>
                        {m.sessions} session{m.sessions === 1 ? '' : 's'}
                        {m.sessionsRss > 0 ? ` · ${gb(m.sessionsRss)}` : ''}
                        {m.maxSessions > 0 ? ` · max ${m.maxSessions}` : ''}
                    </span>
                )}
                {r.roots.length > 0 && <span class="mono">{r.roots.join(', ')}</span>}
                {r.bypass && <span>bypass by default</span>}
            </div>
            {RunnerUpdate(r)}
        </div>
    );
}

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
                {p.plan && <span class="tag">{p.plan}</span>}
                <span class={`chip push ${PSTATE[p.state]}`}>
                    {p.state === 'limited' ? `limited for ${ago(now.value, p.limitedUntil)}` : p.state}
                </span>
            </div>
            <div class="dim sm row-gap wrap">
                {p.account && <span>{p.account}</span>}
                <span>{p.running} running</span>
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
                    {lg.status === 'open' && (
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
