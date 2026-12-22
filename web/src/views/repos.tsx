// The other repositories of a project, as rows to edit: on its settings page and for a new one.

import type { Follow, ProjectRepo } from '../api';
import { Icon } from '../ui';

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
