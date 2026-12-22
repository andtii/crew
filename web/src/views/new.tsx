// A new project: its repository, its folder on each machine, and what it knows from the start.

import { st, np, createProject, defaultLead, openProjects, idFor } from '../store';
import { isUp, memoryName } from '../derive';
import { Header, To } from '../ui';
import { RepoRows } from './repos';

const example = (os: string) => (os === 'win32' ? 'C:\\Dev\\…' : os === 'darwin' ? '/Users/you/dev/…' : '/home/you/dev/…');

export function NewProject() {
    const up = st.runners.filter(isUp);
    const machines = [...new Set([...up.map((r) => r.name), ...Object.keys(np.dirs)])];
    const auto = np.repo.trim().replace(/\.git$/, '').split('/').pop() ?? '';
    const name = np.name.trim() || auto;
    const id = idFor(name);
    const taken = id !== '' && st.projects.some((p) => p.row.id === id);
    const copies = openProjects.value
        .map((p) => ({ p: p.row, own: st.memories.filter((m) => m.project === p.row.id && m.text.trim() !== '') }))
        .filter((x) => x.own.length > 0);
    const owner = st.memories.some((m) => m.name === 'owner' && !m.project);
    const Choice = (value: string, title: string, text: string) => (
        <label key={value} class={`pick-card ${np.from === value ? 'on' : ''}`}>
            <input type="radio" name="start" checked={np.from === value} onChange={() => (np.from = value)} />
            <span>
                <span class="sm strong block">{title}</span>
                <span class="xs muted">{text}</span>
            </span>
        </label>
    );
    return (
        <div class="stack">
            {Header('New project', 'It gets its own sessions, tasks, messages, memories and settings. Machines and subscriptions stay shared.')}
            {st.projects.length === 0 && (
                <div class="note-bar wide-form">
                    <span class="grow">This is your first: from then on what is here now belongs to it. To sort what is here into several at once, use the overview.</span>
                    {To({ view: 'setup', class: 'btn sm' }, 'Sort into projects')}
                </div>
            )}
            <form class="card wide-form" onSubmit={createProject}>
                <div class="box form">
                    <div class="set-grid flat">
                        <label class="field">
                            {np.repos.length > 0 ? 'Main repository' : 'Repository'}
                            <input class="mono" placeholder="owner/name" model={() => np.repo} />
                        </label>
                        <label class="field">
                            Name
                            <input placeholder={auto || 'Taken from the repository'} model={() => np.name} />
                        </label>
                    </div>
                    <fieldset class="plain-set">
                        <legend class="sm strong">More repositories</legend>
                        {RepoRows(np.repos, (l) => (np.repos = l))}
                    </fieldset>
                    {taken && <div class="bad sm" role="alert">There is a project {id} already.</div>}
                    {machines.length > 0 && (
                        <div class="set-grid flat">
                            {machines.map((m) => (
                                <label key={m} class="field">
                                    Folder on {m}
                                    <input class="mono" placeholder={example(st.runners.find((r) => r.name === m)?.os ?? '')} value={np.dirs[m] ?? ''} onInput={(e: Event) => (np.dirs = { ...np.dirs, [m]: (e.target as HTMLInputElement).value })} />
                                </label>
                            ))}
                        </div>
                    )}
                    <fieldset class="plain-set">
                        <legend class="sm strong">Memories to start with</legend>
                        <div class="pick-cards">
                            {Choice('', 'None', 'The sessions write them as they learn.')}
                            {copies.map(({ p, own }) => Choice(p.id, `A copy of ${p.name}’s`, `${own.length === 1 ? 'The one' : `All ${own.length}`}, to edit down: ${own.slice(0, 3).map(memoryName).join(', ')}${own.length > 3 ? '…' : ''}.`))}
                        </div>
                        {owner && <p class="sm muted">The owner memory always comes along, so it knows what is yours to decide.</p>}
                    </fieldset>
                    <label class="check sm">
                        <input type="checkbox" model={() => np.lead} disabled={up.length === 0} /> Start a coordinator for it right away
                    </label>
                    {np.lead && (
                        <div class="set-grid flat">
                            <label class="field">
                                On
                                <select model={() => np.on}>
                                    <option value="">The machine with its folder</option>
                                    {up.map((r) => <option key={r.name} value={r.name}>{r.name}</option>)}
                                </select>
                            </label>
                            <label class="field">
                                First message
                                <input placeholder={defaultLead(name || 'new')} model={() => np.prompt} />
                            </label>
                        </div>
                    )}
                    <div class="row-gap wrap">
                        <button class="btn primary" type="submit" disabled={np.busy || taken || !id}>{np.busy ? 'Creating…' : 'Create project'}</button>
                        {To({ view: 'home', class: 'btn' }, 'Cancel')}
                    </div>
                </div>
            </form>
        </div>
    );
}
