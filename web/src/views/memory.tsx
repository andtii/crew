// What a project's sessions know from the start, and what they can open when they need it.

import type { Memory } from '../api';
import { st, ui, now, mem, memoryRef, editMemory, saveMemory, copyMemoryTo, showBefore, bringBack, NEW_MEMORY, projectOf, openProjects } from '../store';
import { memoriesOf, startMemories, memoryName, chars, short, tileOf, SHARED, leadOf } from '../derive';
import { ago } from '../util';
import { Icon, Header, Tile } from '../ui';
import { Markdown } from '../markdown';

const tile = (m: Memory) => (m.project ? tileOf(m.project) : SHARED);

/** Who a memory reaches, in words. */
function readers(m: Memory, name: string): string {
    const some = st.projects.length > 0;
    if (m.name === 'owner') return some ? 'every session in every project' : 'every session';
    if (m.name === 'crew') return name ? `every ${name} session` : 'every session crew starts';
    if (m.name === 'coordinator') return name ? `${name}’s coordinator` : 'the coordinator, across handovers';
    if (m.name === 'delegate') return 'the cloud sessions’ briefs: what the coordinator may decide for you';
    return `whoever opens it, with crew memory ${memoryRef(m)}`;
}

export function MemoryPage() {
    const p = projectOf(ui.project);
    const name = p?.name ?? '';
    const groups = memoriesOf(ui.project);
    const flat = groups.flatMap((g) => g.items);
    const fresh = mem.editing === NEW_MEMORY;
    const cur = flat.find((m) => memoryRef(m) === ui.memory) ?? flat.find((m) => m.name === 'crew') ?? flat[0];
    const start = startMemories(ui.project);
    const size = start.reduce((n, m) => n + m.text.length, 0);
    const lead = st.memories.find((m) => m.name === 'coordinator' && (m.project ?? '') === ui.project)?.text.length ?? 0;
    const picked = ui.memory !== '' || fresh;
    return (
        <div class="stack">
            {Header(
                name ? `${name} memory` : 'Memory',
                name ? `What ${name}’s sessions know from the start. No other project reads it.` : 'What the sessions know from the start.',
                <button class="btn primary" onClick={() => { mem.editing = NEW_MEMORY; mem.name = ''; mem.text = ''; }}>
                    {Icon('plus', 16)} New memory{name ? ` in ${name}` : ''}
                </button>,
                p ? { of: tileOf(p.id) } : undefined,
            )}
            <section class="card starts" aria-label="What a new session is given">
                <span class="strong">A new {name ? `${name} ` : ''}session starts with</span>
                {start.map((m) => (
                    <span key={memoryRef(m)} class="start-chip">
                        {p && Tile(tile(m), 16)}
                        {memoryName(m)}
                    </span>
                ))}
                <span class="muted sm">
                    {start.length === 0 ? 'nothing yet: write what it must know.' : `${chars(size)} characters.${p && !start.some((m) => m.project) ? ` ${name} has no memory of its own yet.` : lead > 0 ? ` The coordinator gets ${chars(lead)} more.` : ''}`}
                </span>
            </section>
            <div class={`split mem-split ${picked ? 'has-sel' : ''}`}>
                <section class="card mem-list" aria-label="Memories">
                    {groups.map((g) => (
                        <div key={g.title}>
                            <div class="mem-group">
                                <span class="sm strong">{g.title}</span>
                                <span class="xs dim">{g.note}</span>
                            </div>
                            {g.items.map((m) => {
                                const ref = memoryRef(m);
                                const on = !fresh && cur && memoryRef(cur) === ref;
                                return (
                                    <button key={ref} class={`mem-row ${on ? 'sel' : ''}`} aria-pressed={on ? 'true' : 'false'} onClick={() => { ui.memory = ref; mem.editing = ''; mem.copying = false; }}>
                                        {p && Tile(tile(m), 18)}
                                        <span class="grow">
                                            <span class="mono sm ellipsis block">{memoryName(m)}</span>
                                            <span class="xs dim">{m.updated > 0 ? `${ago(m.updated, now.value)} ago` : 'not written yet'}</span>
                                        </span>
                                        <span class="xs dim num">{m.updated > 0 ? chars(m.text.length) : 'empty'}</span>
                                    </button>
                                );
                            })}
                        </div>
                    ))}
                </section>
                {fresh ? NewMemory(name) : cur && One(cur, name)}
            </div>
        </div>
    );
}

const Editor = (hint: string) => (
    <>
        <label class="field">
            <span class="sr-only">Text</span>
            <textarea class="mem-text" rows={18} placeholder={hint} model={() => mem.text} />
        </label>
        <div class="row-gap">
            <button class="btn primary" type="submit" disabled={mem.busy}>{mem.busy ? 'Saving…' : 'Save'}</button>
            <button class="btn" type="button" onClick={() => (mem.editing = '')}>Cancel</button>
            <span class="sm dim push">{chars(mem.text.length)} characters</span>
        </div>
    </>
);

function NewMemory(name: string) {
    return (
        <section class="card main-pane" aria-labelledby="mem">
            <div class="card-head">
                {name && Tile(tileOf(ui.project))}
                <h2 id="mem">New memory{name ? ` in ${name}` : ''}</h2>
            </div>
            <form class="box form" onSubmit={saveMemory}>
                <label class="field">
                    Name
                    <input class="mono" placeholder="deploy, conventions, coordinator-live…" model={() => mem.name} />
                </label>
                {Editor('What it says. A session opens it by its name.')}
            </form>
        </section>
    );
}

function One(m: Memory, name: string) {
    const ref = memoryRef(m);
    const editing = mem.editing === ref;
    const p = projectOf(m.project);
    const others = openProjects.value.filter((x) => x.row.id !== m.project);
    const before = mem.was && memoryRef(mem.was) === ref ? (mem.was.was ?? '') : '';
    const lead = m.name === 'coordinator' && leadOf(ui.project).status === 'none';
    return (
        <section class="card main-pane" aria-labelledby="mem">
            <div class="card-head">
                <button class="btn sm ghost back" onClick={() => (ui.memory = '')} aria-label="All memories">←</button>
                {projectOf(ui.project) && Tile(tile(m))}
                <h2 id="mem" class="mono">{memoryName(m)}</h2>
                {!editing && m.name !== 'owner' && m.updated > 0 && others.length > 0 && (mem.copying ? (
                    <select class="btn-select" aria-label="Copy it to" value="" onChange={(e: Event) => copyMemoryTo(m, (e.target as HTMLSelectElement).value)}>
                        <option value="">Copy it to…</option>
                        {others.map((x) => <option key={x.row.id} value={x.row.id}>{x.row.name}</option>)}
                    </select>
                ) : (
                    <button class="btn" onClick={() => (mem.copying = true)}>Copy to another project</button>
                ))}
                {!editing && <button class="btn" onClick={() => editMemory(ref)}>{m.updated > 0 ? 'Edit' : 'Write it'}</button>}
            </div>
            <div class="mem-facts sm muted">
                <span>Read by {readers(m, p?.name ?? name)}{lead ? ', when it has one' : ''}</span>
                {m.updated > 0 && <span title={new Date(m.updated).toLocaleString()}>Changed {ago(m.updated, now.value)} ago by {short(m.by)}</span>}
                {!!m.wasAt && !editing && (
                    <button class="linkish" aria-expanded={before ? 'true' : 'false'} onClick={() => (before ? (mem.was = null) : showBefore(m))}>
                        {before ? 'Show it as it is now' : `Before ${short(m.wasBy ?? '')} rewrote it ${ago(m.wasAt, now.value)} ago`}
                    </button>
                )}
                {st.projects.length > 0 && <span class="mono xs" title="Its name for crew memory">{ref}</span>}
            </div>
            {editing ? (
                <form class="box form" onSubmit={saveMemory}>
                    {Editor('What it must know: conventions, decisions, lessons…')}
                </form>
            ) : before ? (
                <div class="mem-text-view">
                    <div class="row-gap wrap">
                        <span class="muted sm">This is the text before the rewrite: {chars(before.length)} characters, now {chars(m.text.length)}.</span>
                        <button class="btn" disabled={mem.busy} onClick={() => bringBack(m)}>Bring it back</button>
                    </div>
                    {Markdown(before)}
                </div>
            ) : (
                <div class="mem-text-view">
                    {m.updated > 0 ? Markdown(m.text) : <p class="muted">Nothing here yet. {m.name === 'crew' ? 'Write what every session must know from the start, or let them write it as they learn.' : 'Its coordinator writes down what the next one must know.'}</p>}
                </div>
            )}
        </section>
    );
}
