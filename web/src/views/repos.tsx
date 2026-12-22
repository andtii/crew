// The other repositories of a project, as rows to edit: on its settings page and for a new one.

import { signal } from 'sigx';
import type { Follow, ProjectRepo, Runner } from '../api';
import { st, set, act, refresh, shortRepo, sameRepo } from '../store';
import { isUp } from '../derive';
import { Icon, Card } from '../ui';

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
