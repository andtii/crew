// The other repositories of a project, as rows to edit: on its settings page and for a new one.

import { signal } from 'sigx';
import type { Follow, OwnerRepo, ProjectRepo, Runner } from '../api';
import { rpc } from '../api';
import { st, set, act, refresh, shortRepo, sameRepo } from '../store';
import { isUp } from '../derive';
import { Icon, Card, Chip } from '../ui';

export const FOLLOW: [Follow, string][] = [
    ['on', 'Remind the coordinator'],
    ['quiet', 'List only'],
    ['off', 'Don’t follow'],
];

/** `main`: makes a row the project's main repository, where that can be chosen. */
export function RepoRows(list: ProjectRepo[], save: (l: ProjectRepo[]) => void, main?: (i: number) => void) {
    const change = (i: number, x: Partial<ProjectRepo>) => save(list.map((r, j) => (j === i ? { ...r, ...x } : r)));
    const row = (r: ProjectRepo, i: number) => (
        <div key={i} class="line wrap repo-row">
            <label class="grow">
                <span class="sr-only">Repository {i + 2}</span>
                <input class="full mono" placeholder="owner/name, or the name alone" value={r.repo} onInput={(e: Event) => change(i, { repo: (e.target as HTMLInputElement).value })} />
            </label>
            <select aria-label={`Follow the pull requests of ${r.repo || 'this repository'}`} value={r.follow} onChange={(e: Event) => change(i, { follow: (e.target as HTMLSelectElement).value as Follow })}>
                {FOLLOW.map(([v, text]) => <option key={v} value={v} selected={v === r.follow}>{text}</option>)}
            </select>
            {main && <button class="btn" type="button" disabled={!r.repo.trim()} onClick={() => main(i)}>Make main</button>}
            <button class="btn" type="button" onClick={() => save(list.filter((_, j) => j !== i))}>Remove</button>
        </div>
    );
    return (
        <>
            {list.map(row)}
            <div class="line wrap">
                <span class="sm muted grow">The coordinator, tasks and memories are shared. A number in another repository is written with its name, like router#12.</span>
                <button class="btn" type="button" onClick={() => save([...list, { repo: '', follow: 'quiet' }])}>{Icon('plus', 16)} Add a repository</button>
            </div>
        </>
    );
}

const looking = signal({ on: false });

/** Asks the machines to look again, and waits for the ones that are up. */
async function lookAgain() {
    looking.on = true;
    const before = new Map(st.runners.map((r) => [r.name, r.looked ?? 0]));
    if (await act('repos-look', {})) {
        const waits = () => st.runners.some((r) => isUp(r) && r.looked && r.looked === before.get(r.name));
        for (let i = 0; i < 25 && waits(); i++) {
            await new Promise((r) => setTimeout(r, 3000));
            await refresh();
        }
    }
    looking.on = false;
}

/** Where each machine has the project's repositories: found by their remotes, or as a person said. */
export function Places(repos: string[]) {
    const list = repos.filter((r) => r.includes('/'));
    const said = (m: string, r: string) => set.places.find((x) => x.runner === m && sameRepo(x.repo, r))?.dir ?? '';
    const say = (m: string, repo: string, dir: string) => {
        const rest = set.places.filter((x) => !(x.runner === m && sameRepo(x.repo, repo)));
        set.places = dir ? [...rest, { runner: m, repo, dir }] : rest;
    };
    const Machine = (m: Runner) => {
        const at = (r: string) => st.repoAt.find((x) => x.runner === m.name && sameRepo(x.repo, r));
        const here = list.filter((r) => at(r)?.dir && !at(r)?.note).length;
        const wrong = list.some((r) => at(r)?.note);
        return (
            <details key={m.name} class="places" open={wrong}>
                <summary class="line">
                    <span class="mono sm strong grow">{m.name}</span>
                    <span class={`sm ${wrong ? 'warn' : 'muted'}`}>
                        {!m.looked ? 'It hasn’t looked: its crew may be older than this' : here === list.length ? 'Has them all' : `Has ${here} of ${list.length}`}
                    </span>
                </summary>
                {list.map((r) => {
                    const x = at(r);
                    return (
                        <div key={r} class="line wrap place-row">
                            <span class="mono sm set-machine ellipsis" title={r}>{shortRepo(r)}</span>
                            <label class="grow">
                                <span class="sr-only">Folder of {r} on {m.name}</span>
                                <input class="full mono" value={said(m.name, r)} placeholder={x?.dir || (m.looked ? 'Not found on this machine' : '')} onInput={(e: Event) => say(m.name, r, (e.target as HTMLInputElement).value)} />
                            </label>
                            {x?.note && <span class="sm warn">{x.note}</span>}
                            {m.looked && m.trees && isUp(m) && !x?.dir && x?.note !== 'being cloned' && !said(m.name, r) && (
                                <button class="btn sm" type="button" title={`Clones ${r} into the project’s folder on ${m.name}`} onClick={() => confirm(`Clone ${r} on ${m.name}?`) && act('repo-clone', { repo: r, on: m.name, project: set.id }).then(() => refresh())}>Clone</button>
                            )}
                            {(x?.others.length ?? 0) > 0 && !said(m.name, r) && <span class="xs dim place-also">Also in {x?.others.join(', ')}</span>}
                        </div>
                    );
                })}
            </details>
        );
    };
    return Card(
        { title: 'On the machines', id: 'set-places', right: <button class="btn sm" type="button" disabled={looking.on} onClick={lookAgain}>{looking.on ? 'Looking…' : 'Look again'}</button> },
        <div>
            {st.runners.length === 0 && <div class="empty-row plain-empty">No machine yet.</div>}
            {st.runners.map(Machine)}
            <div class="line"><span class="sm muted">Each machine finds them by their remote’s address, whatever the folders are called. Write a folder only where it picked the wrong one: a full path, ~/…, or one inside the runner’s own folder.</span></div>
        </div>,
    );
}

/** Where crew puts what it clones and the worktrees it makes for sessions. */
export function Arranged(id: string) {
    const usual = { folder: `found by itself, else ${id}`, main: '{repo}/main', tree: '{repo}/branches/{name}', branch: 'crew/{name}' };
    const field = (k: keyof typeof usual, label: string) => (
        <label class="field">
            {label}
            <input class="mono" placeholder={usual[k]} value={set.layout[k]} onInput={(e: Event) => (set.layout = { ...set.layout, [k]: (e.target as HTMLInputElement).value })} />
        </label>
    );
    const show = (x: string) => x.replaceAll('{owner}', 'owner').replaceAll('{repo}', 'router').replaceAll('{name}', 's12-fix-links');
    return Card(
        { title: 'New clones and worktrees', id: 'set-layout' },
        <div>
            <div class="set-grid">
                {field('folder', 'Project folder')}
                {field('main', 'Clones')}
                {field('tree', 'Worktrees')}
                {field('branch', 'Branches')}
            </div>
            <div class="line">
                <span class="sm muted">
                    A session started in a repository gets a worktree of its own, like <span class="mono">{show(set.layout.tree || usual.tree)}</span> on branch <span class="mono">{show(set.layout.branch || usual.branch)}</span>. Paths are relative to the project’s folder on each machine, with / on every system. What is there already stays where it is.
                </span>
            </div>
        </div>,
    );
}

const own = signal({ open: false, name: '', busy: false, error: '', from: '', list: [] as OwnerRepo[], ticked: [] as string[], follow: 'quiet' as Follow });

async function listOwner() {
    own.busy = true;
    own.error = '';
    try {
        const list = (await rpc('owner-repos', { name: own.name.trim() })) as OwnerRepo[];
        own.list = list;
        own.from = own.name.trim();
        own.ticked = list.filter((r) => !r.fork && !r.archived && free(r)).map((r) => r.repo);
        if (list.length === 0) own.error = 'It has no repository this hub’s GitHub login can see.';
    } catch (e) {
        own.list = [];
        own.error = (e as Error).message;
    }
    own.busy = false;
}

const free = (r: OwnerRepo) => !r.project && !sameRepo(r.repo, set.repo) && !set.repos.some((x) => sameRepo(x.repo, r.repo));

/** Adds every repository of an organisation, or the ones ticked, to the rows above. */
export function FromOwner() {
    if (!own.open) {
        return (
            <div class="line wrap">
                <span class="sm muted grow">Or pick from everything an organisation or user has on GitHub.</span>
                <button class="btn" type="button" onClick={() => own.$set({ ...own, open: true, name: own.name || set.repo.split('/')[0] || '', list: [], error: '' })}>{Icon('plus', 16)} Add an organisation</button>
            </div>
        );
    }
    const picked = own.list.filter((r) => free(r) && own.ticked.includes(r.repo));
    const add = () => {
        const rows = picked.map((r) => ({ repo: r.repo, follow: own.follow }));
        if (!set.repo.trim() && rows.length > 0) {
            set.repo = rows.shift()!.repo;
        }
        set.repos = [...set.repos, ...rows];
        own.open = false;
    };
    return (
        <div class="owner-pick">
            <div class="line wrap repo-row">
                <label class="grow">
                    <span class="sr-only">Organisation or user on GitHub</span>
                    <input class="full mono" placeholder="organisation or user" value={own.name} onInput={(e: Event) => (own.name = (e.target as HTMLInputElement).value)} onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); void listOwner(); } }} />
                </label>
                <button class="btn" type="button" disabled={own.busy || !own.name.trim()} onClick={listOwner}>{own.busy ? 'Asking GitHub…' : 'List'}</button>
                <button class="btn" type="button" onClick={() => (own.open = false)}>Cancel</button>
            </div>
            {own.error && <div class="line"><span class="sm warn">{own.error}</span></div>}
            {own.list.length > 0 && (
                <div class="owner-list" role="group" aria-label={`Repositories of ${own.from}`}>
                    {own.list.map((r) => (
                        <label key={r.repo} class="line owner-row">
                            <input type="checkbox" disabled={!free(r)} checked={free(r) && own.ticked.includes(r.repo)} onChange={(e: Event) => (own.ticked = (e.target as HTMLInputElement).checked ? [...own.ticked, r.repo] : own.ticked.filter((x) => x !== r.repo))} />
                            <span class="grow ellipsis">
                                <span class="mono sm strong">{shortRepo(r.repo)}</span> <span class="sm muted">{r.description}</span>
                            </span>
                            {r.private && Chip('off', 'Private')}
                            {r.fork && Chip('off', 'Fork')}
                            {r.archived && Chip('off', 'Archived')}
                            {!free(r) && <span class="xs dim">{r.project && r.project !== set.id ? `In ${r.project}` : 'Here already'}</span>}
                        </label>
                    ))}
                </div>
            )}
            {own.list.length > 0 && (
                <div class="line wrap repo-row">
                    <button class="btn" type="button" onClick={() => (own.ticked = picked.length > 0 ? [] : own.list.filter(free).map((r) => r.repo))}>{picked.length > 0 ? 'Tick none' : 'Tick all'}</button>
                    <span class="sm muted grow">Saved with the rest of the page.</span>
                    <select aria-label="Follow their pull requests" value={own.follow} onChange={(e: Event) => (own.follow = (e.target as HTMLSelectElement).value as Follow)}>
                        {FOLLOW.map(([v, text]) => <option key={v} value={v} selected={v === own.follow}>{text}</option>)}
                    </select>
                    <button class="btn primary" type="button" disabled={picked.length === 0} onClick={add}>Add {picked.length}</button>
                </div>
            )}
        </div>
    );
}

/** The worktrees crew made for this project's sessions, and which of them can go. */
export function Worktrees(id: string) {
    const list = st.trees.filter((t) => t.project === id);
    if (list.length === 0) return null;
    return Card(
        { title: 'Worktrees of sessions', id: 'set-trees', right: <button class="btn sm" type="button" onClick={() => act('trees-look', { project: id }).then(() => refresh())}>Look again</button> },
        <div>
            {list.map((t) => (
                <div key={t.id} class="line wrap">
                    <span class="grow set-share">
                        <span class="mono sm strong block tree-dir">{t.dir}</span>
                        <span class="xs dim">{t.runner} · {t.session}{t.pr > 0 ? ` · ${shortRepo(t.repo)}#${t.pr} merged` : ''} · {t.state}</span>
                    </span>
                    {t.ready && <button class="btn sm" type="button" onClick={() => confirm(`Remove ${t.dir} on ${t.runner}? Its machine checks once more that everything in it is committed.`) && act('tree-remove', { id: t.id }).then(() => refresh())}>Remove</button>}
                </div>
            ))}
            <div class="line"><span class="sm muted">Once the work in one is merged, everything is committed and no session uses it, crew asks you on Home before it removes it. The branch on GitHub stays.</span></div>
        </div>,
    );
}
