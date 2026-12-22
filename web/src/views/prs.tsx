// A project's pull requests: what is due, newest first, and what waits for someone else.

import { PR_STATUSES, type PrRow } from '../api';
import { signal } from 'sigx';
import { st, ui, now, prUrl, refresh, prs, repo, reposOf, repoLabel, shortRepo, sameRepo, projectOf, coordinatorOf, act } from '../store';
import { prState, syncFor, short, tileOf } from '../derive';
import { ago, splitTitle } from '../util';
import { Icon, Header, Chip, To } from '../ui';

const DAY = 86400000;

// In the order they need someone: what is due on the crew first, then what waits on others.
const GROUP: Record<string, { label: string; hint: string }> = {
    'RE-REVIEW DUE': { label: 'Re-review due', hint: 'pushed since the last review' },
    'REVIEW DUE': { label: 'Review due', hint: 'not reviewed yet' },
    'APPROVED, STALE': { label: 'Approved, pushed since', hint: 'approved, then the author pushed again' },
    'APPROVED, NOT LANDED': { label: 'Approved, not landed', hint: 'approved with no landing mark yet' },
    'WAITING AUTHOR': { label: 'Waiting for the author', hint: 'changes asked for, nothing pushed since' },
    DRAFT: { label: 'Drafts', hint: 'not ready for review' },
};

/** The rows under a heading per state, in the order of PR_STATUSES; the heading only where there are two kinds or more. */
function Grouped(list: PrRow[]) {
    const kinds = PR_STATUSES.filter((s) => list.some((p) => p.status === s));
    const others = list.filter((p) => !PR_STATUSES.includes(p.status));
    if (kinds.length + (others.length > 0 ? 1 : 0) <= 1) return list.map(Row);
    return (
        <>
            {kinds.map((s) => (
                <div key={s}>
                    <div class="subhead">{GROUP[s]?.label ?? s} <span class="count">{list.filter((p) => p.status === s).length}</span> <span class="pr-hint">{GROUP[s]?.hint ?? ''}</span></div>
                    {list.filter((p) => p.status === s).map(Row)}
                </div>
            ))}
            {others.map(Row)}
        </>
    );
}
const FIRST = 12;
const reading = signal({ on: false });
// The repository picked in a project of several ('' = all of them).
const only = signal({ project: '', repo: '' });

/** What is known about it, in a line: who has it, its verdict, who wrote it. */
function markOf(p: PrRow): string {
    const out: string[] = [];
    if (p.waiting) out.push(`Not answered yet${p.waitingAt ? ` (${ago(p.waitingAt, now.value)})` : ''}: ${p.waiting}`);
    if (p.mark) out.push(`${p.mark}${p.markBy ? ` (${short(p.markBy)})` : ''}`);
    if (p.verdict) out.push(`${p.verdict === 'APPROVE' ? 'Approved' : 'Changes needed'}${p.verdictBy ? `${p.verdict === 'APPROVE' ? '' : ','} by ${short(p.verdictBy)}` : ''}`);
    if (out.length === 0 && p.due) out.push('Nobody has it yet');
    if (p.author) out.push(`written by ${p.author}`);
    return out.map((x, i) => (i === 0 ? `${x[0].toUpperCase()}${x.slice(1)}` : x)).join('. ').replace('. written by', ', written by');
}

const Row = (p: PrRow) => {
    const s = prState(p);
    const t = splitTitle(p.title);
    // Red only for what is due: an old draft or one that waits for its author isn't late.
    const late = p.due && now.value - p.since > DAY;
    return (
        <a key={`${p.repo}#${p.number}`} class="pr line" href={prUrl(p) || undefined} target="_blank" rel="noreferrer">
            <span class="mono sm accent pr-n ellipsis" title={p.repo || undefined}>{repoLabel(p.repo || st.repo) || (reposOf(ui.project).length > 1 ? shortRepo(p.repo || st.repo) : '')}#{p.number}</span>
            <span class="pr-main">
                <span class="strong block">{t.areas.length > 0 ? `${t.areas.join(', ')}: ` : ''}{t.text}{t.ref ? ` (${t.ref})` : ''}</span>
                <span class="sm muted">{markOf(p)}</span>
            </span>
            {Chip(s.tone, s.text)}
            <span class={`sm pr-age ${late ? 'bad' : 'muted'}`} title={`since ${new Date(p.since).toLocaleString()}`}>{ago(p.since, now.value)}</span>
        </a>
    );
};

async function readAgain() {
    reading.on = true;
    const before = syncFor(ui.project).at;
    if (await act('prs-sync', { project: ui.project || 'all' })) {
        // The hub reads GitHub in the background: the snapshot shows when it has.
        for (let i = 0; i < 15 && syncFor(ui.project).at === before; i++) {
            await new Promise((r) => setTimeout(r, 2000));
            await refresh();
        }
    }
    reading.on = false;
}

export function Prs() {
    const p = projectOf(ui.project);
    const name = p?.name ?? '';
    const rs = reposOf(ui.project).filter((r) => r.follow !== 'off');
    const pick = only.project === ui.project && rs.some((r) => sameRepo(r.repo, only.repo)) ? only.repo : '';
    const inRepo = (r: string) => prs.value.filter((x) => sameRepo(x.repo || st.repo, r));
    const mine = pick ? inRepo(pick) : prs.value;
    const newest = [...mine].sort((a, b) => b.since - a.since);
    // Due ones by how they need someone (a re-review before a first review), newest first in each.
    const order = (x: PrRow) => { const i = PR_STATUSES.indexOf(x.status); return i < 0 ? PR_STATUSES.length : i; };
    const due = newest.filter((x) => x.due).sort((a, b) => order(a) - order(b));
    const rest = newest.filter((x) => !x.due).sort((a, b) => order(a) - order(b));
    const lead = coordinatorOf(ui.project);
    const sync = syncFor(ui.project);
    const drafts = rest.filter((x) => x.draft).length;
    const shown = ui.prAll ? due : due.slice(0, FIRST);
    const off = !repo.value ? 'repo' : !sync.on ? 'off' : '';
    const sub = off === 'repo'
        ? p ? `${name} has no repository yet.` : 'No repository configured: start the hub with CREW_REPO=owner/name.'
        : off === 'off'
        ? `${name} doesn’t follow its pull requests.`
        : `${prs.value.length} open${rs.length > 1 ? ` in ${rs.length} repositories` : ''}. ${lead ? `${lead.id} works through them; a mark says who has one.` : 'Without a coordinator, reviews wait for you.'}${p?.follow === 'quiet' ? ' It isn’t reminded of them.' : ''}`;
    return (
        <div class={`stack ${rs.length > 1 ? 'many-repos' : ''}`}>
            {Header(
                name ? `${name} pull requests` : 'Pull requests',
                sub,
                !off && (
                    <>
                        <span class="sm dim">{sync.at > 0 ? `Read from GitHub ${ago(sync.at, now.value)} ago` : 'Not read from GitHub yet'}{sync.note ? `. ${sync.note}` : ''}</span>
                        <button class="btn" onClick={readAgain} disabled={reading.on}>{reading.on ? 'Reading…' : 'Read again'}</button>
                    </>
                ),
                p ? { of: tileOf(p.id) } : undefined,
            )}
            {off ? (
                <section class="card">
                    <div class="empty-row plain-empty">
                        {p ? <span>{off === 'repo' ? 'Give the project its repository' : 'Turn following on'} in {To({ view: 'settings' }, 'its settings')}.</span> : 'Nothing to show.'}
                    </div>
                </section>
            ) : (
                <>
                    {rs.length > 1 && (
                        <div class="row-gap wrap" role="group" aria-label="Repository">
                            {['', ...rs.map((r) => r.repo)].map((r) => {
                                const on = pick === r;
                                const n = (r ? inRepo(r) : prs.value).length;
                                // Only those with something open, and the one picked.
                                if (r && n === 0 && !on) return null;
                                return (
                                    <button key={r} type="button" class={`pill-btn ${on ? 'on' : ''}`} aria-pressed={on ? 'true' : 'false'} title={r || undefined} onClick={() => { only.project = ui.project; only.repo = r; }}>
                                        {r ? repoLabel(r) || shortRepo(r) : 'All'} <span class="count">{n}</span>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                    <section class="card" aria-labelledby="due">
                        <div class="card-head">
                            <h2 id="due">Review due <span class="count">{due.length}</span></h2>
                            <span class="sm muted">Re-reviews first, newest first</span>
                        </div>
                        {due.length === 0 && <div class="empty-row">{Icon('check')} {mine.length === 0 ? 'No open pull requests.' : 'Nothing is due.'}</div>}
                        {Grouped(shown)}
                        {due.length > shown.length && (
                            <button class="more-row" onClick={() => (ui.prAll = true)}>
                                {due.length - shown.length} more are due: show them all
                            </button>
                        )}
                    </section>
                    {rest.length > 0 && (
                        <details class="card fold">
                            <summary class="card-head">
                                <h2>Not due <span class="count">{rest.length}</span></h2>
                                <span class="sm muted">{[rest.length - drafts > 0 ? `${rest.length - drafts} wait${rest.length - drafts === 1 ? 's' : ''} for ${rest.length - drafts === 1 ? 'its author or a merge' : 'their authors or a merge'}` : '', drafts > 0 ? `${drafts} draft${drafts === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ')}</span>
                            </summary>
                            {Grouped(rest)}
                        </details>
                    )}
                </>
            )}
            {!p && st.projects.length > 0 && <div class="sm dim">Every project’s together. Open one in the sidebar for its own.</div>}
        </div>
    );
}
