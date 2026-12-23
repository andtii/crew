// A project's own settings. Where it says nothing, the crew's setting counts.

import { FOLLOW, RepoRows, Places, Arranged, FromOwner, Worktrees } from './repos';
import { MODES, modelLabel, MODEL_CHOICES } from '../api';
import { st, ui, now, set, saveSettings, archiveProject, projectOf, openProjects, openSettings } from '../store';
import { tileOf, accounts, fits, isUp, machineOf } from '../derive';
import { ago } from '../util';
import { Icon, Card, Header, To } from '../ui';

/** Swaps a repository with the main one: each keeps how it is followed. */
function makeMain(i: number) {
    const r = set.repos[i];
    const was = { repo: set.repo, follow: set.follow };
    set.repos = was.repo.trim() ? set.repos.map((x, j) => (j === i ? was : x)) : set.repos.filter((_, j) => j !== i);
    set.repo = r.repo;
    set.follow = r.follow;
}

export function Settings() {
    const p = projectOf(ui.project);
    if (!p) return null;
    if (set.id !== p.id) {
        // Not during this render: the draft is a signal it reads.
        queueMicrotask(() => set.id !== ui.project && openSettings());
        return <div class="muted">Reading {p.name}’s settings…</div>;
    }
    const name = p.name;
    const machines = [...new Set([...st.runners.filter(isUp).map((r) => r.name), ...Object.keys(set.shares).filter((r) => set.shares[r] > 0)])].sort();
    const share = (r: string, n: number) => (set.shares = { ...set.shares, [r]: Math.max(0, n) });
    const subs = accounts();
    const toggleSub = (sub: string) => {
        const all = subs.map((x) => x.name);
        const on = set.some ? set.profiles : all;
        const next = on.includes(sub) ? on.filter((x) => x !== sub) : [...on, sub];
        if (next.length === 0) return; // none would mean all of them to the hub
        set.profiles = next;
        set.some = all.some((x) => !next.includes(x));
    };
    const saved = set.saved > 0 && Date.now() - set.saved < 8000 && now.value > 0;
    const others = openProjects.value.length > 1;
    const Cross = (value: string, title: string, text: string) => (
        <label key={value} class="choice">
            <input type="radio" name="between" checked={set.between === value} onChange={() => (set.between = value)} />
            <span>
                <span class="strong block">{title}</span>
                <span class="sm muted">{text}</span>
            </span>
        </label>
    );
    const Save = () => (
        <>
            {saved && <span class="sm ok" role="status">Saved</span>}
            <button class="btn primary" type="submit" disabled={set.busy}>{set.busy ? 'Saving…' : 'Save changes'}</button>
        </>
    );
    return (
        <form class="stack settings" onSubmit={saveSettings}>
            {Header(`${name} settings`, `These apply to ${name} only. Where a project says nothing, the fleet’s own setting counts.`, Save(), { of: tileOf(p.id) })}

            {Card(
                { title: 'Project', id: 'set-project' },
                <div class="set-grid">
                    <label class="field">
                        Name
                        <input required model={() => set.name} />
                    </label>
                </div>,
            )}

            {Card(
                { title: 'Repositories', id: 'set-repos', right: <span class="sm muted">Each belongs to one project only.</span> },
                <div>
                    <div class="line wrap repo-row">
                        <label class="grow">
                            <span class="sr-only">Main repository</span>
                            <input class="full mono" placeholder="owner/name" model={() => set.repo} />
                        </label>
                        <select aria-label="Follow the pull requests of the main repository" model={() => set.follow}>
                            {FOLLOW.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
                        </select>
                        <span class="chip">Main</span>
                    </div>
                    {RepoRows(set.repos, (l) => (set.repos = l), makeMain)}
                    {FromOwner()}
                </div>,
            )}

            {Places([set.repo, ...set.repos.map((r) => r.repo)])}

            {Arranged(p.id)}

            {Worktrees(p.id)}

            {Card(
                { title: 'Folders', id: 'set-dirs', right: <span class="sm muted">A session started in one of these belongs to {name}.</span> },
                <div>
                    {set.dirs.map((d, i) => (
                        <div key={i} class="line wrap">
                            <span class="sm set-machine ellipsis">{machineOf(d) || 'any machine'}</span>
                            <label class="grow">
                                <span class="sr-only">Folder {i + 1}</span>
                                <input class="full mono" placeholder="/Users/you/dev/…" value={d} onInput={(e: Event) => (set.dirs = set.dirs.map((x, j) => (j === i ? (e.target as HTMLInputElement).value : x)))} />
                            </label>
                            <button class="btn" type="button" onClick={() => (set.dirs = set.dirs.filter((_, j) => j !== i))}>Remove</button>
                        </div>
                    ))}
                    <div class="line wrap">
                        <span class="sm muted grow">A session that another session starts always gets that session’s project, whatever folder it runs in.</span>
                        <button class="btn" type="button" onClick={() => (set.dirs = [...set.dirs, ''])}>{Icon('plus', 16)} Add a folder</button>
                    </div>
                </div>,
            )}

            {Card(
                { title: 'Share of the machines', id: 'set-shares', right: To({ view: 'fleet', arg: 'shares', class: 'more' }, 'See every project’s share') },
                <div>
                    {machines.length === 0 && <div class="empty-row plain-empty">No machine is up right now.</div>}
                    {machines.map((m) => {
                        const r = st.runners.find((x) => x.name === m);
                        const most = r ? fits(r) : -1;
                        const n = set.shares[m] ?? 0;
                        return (
                            <div key={m} class="line wrap">
                                <span class="grow set-share">
                                    <span class="mono sm strong block">{m}</span>
                                    <span class="xs dim">{!r || !isUp(r) ? 'not there right now' : most >= 0 ? `about ${most} session${most === 1 ? '' : 's'} fit here` : 'it hasn’t said how many fit'}</span>
                                </span>
                                <div class="stepper" role="group" aria-label={`Sessions kept on ${m}`}>
                                    <button type="button" aria-label="Fewer" disabled={n === 0} onClick={() => share(m, n - 1)}>−</button>
                                    <span aria-live="polite">{n === 0 ? 'None kept' : `${n} session${n === 1 ? '' : 's'}`}</span>
                                    <button type="button" aria-label="More" onClick={() => share(m, n + 1)}>+</button>
                                </div>
                            </div>
                        );
                    })}
                    {subs.length > 0 && (
                        <fieldset class="set-subs">
                            <legend class="sm muted">Subscriptions its sessions may use</legend>
                            {subs.map((s) => {
                                const on = !set.some || set.profiles.includes(s.name);
                                const last = on && (set.some ? set.profiles.length : subs.length) === 1;
                                return (
                                    <label key={s.name} class="check sm" title={last ? 'It needs at least one' : undefined}>
                                        <input type="checkbox" checked={on} disabled={last} onChange={() => toggleSub(s.name)} />
                                        {s.name} <span class="dim">{s.limitedUntil > 0 ? `used up, back in ${ago(now.value, s.limitedUntil)}` : s.used < 0 ? 'usage unknown' : s.used === 0 ? 'nothing used' : `${Math.round(s.used * 100)}% of its week used`}</span>
                                    </label>
                                );
                            })}
                        </fieldset>
                    )}
                </div>,
            )}

            {Card(
                { title: 'Coordinator', id: 'set-lead', right: <span class="sm muted">How it starts, also after a crash</span> },
                <>
                    <div class="set-grid">
                        <label class="field">
                            Runs on
                            <select model={() => set.coOn}>
                                <option value="">Not set up</option>
                                {[...new Set([...st.runners.filter(isUp).map((r) => r.name), set.coOn].filter(Boolean))].map((r) => <option key={r} value={r}>{r}</option>)}
                            </select>
                        </label>
                        {set.coOn && (
                            <>
                                <label class="field">
                                    Folder
                                    <input class="mono" placeholder={set.dirs[0] || 'the checkout it works in'} model={() => set.coDir} />
                                </label>
                                <label class="field">
                                    Subscription
                                    <select model={() => set.coProfile}>
                                        <option value="any">Any (most usage left)</option>
                                        <option value="">The machine’s default</option>
                                        {subs.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
                                    </select>
                                </label>
                                <label class="field wide">
                                    First message
                                    <input placeholder={`You are the ${name} coordinator. Check your memory.`} model={() => set.coPrompt} />
                                </label>
                            </>
                        )}
                    </div>
                    {set.coOn && (
                        <label class="check sm set-check">
                            <input type="checkbox" model={() => set.coKeep} /> Bring it back after a crash or a reboot
                        </label>
                    )}
                    {set.coOn && !set.coPrompt.trim() && <div class="card-note warn">Without a first message this part isn’t saved.</div>}
                </>,
            )}

            <section class="card" aria-labelledby="set-cross">
                <div class="card-head"><h2 id="set-cross">Messages from other projects</h2></div>
                <div class="choices" role="radiogroup" aria-labelledby="set-cross">
                    {Cross('coordinators', 'Between coordinators', `Another project’s coordinator can write to ${name}’s. Workers never hear it.`)}
                    {Cross('ask', 'Ask me first', 'Each message waits on Home until you let it through.')}
                    {Cross('none', 'None', `Whoever tries is told that ${name} takes no messages from outside.`)}
                </div>
                {!others && <div class="card-note">There is no other project yet.</div>}
            </section>

            {Card(
                { title: 'New sessions', id: 'set-new' },
                <div class="set-grid">
                    <label class="field">
                        Model
                        <select model={() => set.model}>
                            <option value="">Same as the fleet{st.defaultModel ? ` (${modelLabel(st.defaultModel)})` : ''}</option>
                            {MODEL_CHOICES.filter(([v]) => v !== '').map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                    </label>
                    <label class="field">
                        Permission mode
                        <select model={() => set.mode}>
                            <option value="">Same as the machine’s</option>
                            {MODES.map((m) => <option key={m} value={m}>{m}</option>)}
                        </select>
                    </label>
                    <label class="field">
                        Cloud sessions work in
                        <input class="mono" placeholder={set.repo || 'owner/name'} model={() => set.cloudRepo} />
                    </label>
                </div>,
            )}

            {Card(
                { title: 'Sessions may do this without asking', id: 'set-routine' },
                <>
                    <label class="check sm set-check">
                        <input type="checkbox" model={() => set.routine} /> Push their own branches, open pull requests and claim tasks
                    </label>
                    <div class="card-note">The coordinator may then also lift a limit in a session’s brief. Merging, pushing to the default branch, deploying, deleting, secrets and spending still need you. Sessions get it when they start or resume.</div>
                </>,
            )}

            <div class="row-gap wrap set-save">{Save()}</div>

            <section class="card archive" aria-label="Archive">
                <span class="grow">
                    <span class="strong block">{p.archived ? `${name} is archived` : `Archive ${name}`}</span>
                    <span class="sm muted">{p.archived ? 'Bring it back to start sessions in it again.' : 'Stops its coordinator and takes it off the sidebar. Memories and history stay.'}</span>
                </span>
                <button class={`btn ${p.archived ? '' : 'danger'}`} type="button" onClick={() => archiveProject(p.id, !p.archived)}>{p.archived ? 'Bring it back' : 'Archive project'}</button>
            </section>
        </form>
    );
}
