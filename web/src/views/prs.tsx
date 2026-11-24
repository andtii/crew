// The PR ledger: groups in the order they need attention, each one folds away.

import { PR_STATUSES, type PrRow } from '../api';
import { st, ui, now, duePrs, prUrl, togglePrGroup, refresh, coordinator } from '../store';
import { ago, splitTitle } from '../util';
import { Icon, Header } from '../ui';

const GROUP: Record<string, { label: string; hint: string; tone: string }> = {
    'RE-REVIEW DUE': { label: 'Re-review due', hint: 'Pushed since the last review', tone: 'warn' },
    'REVIEW DUE': { label: 'Review due', hint: 'Not reviewed yet', tone: 'warn' },
    'APPROVED, STALE': { label: 'Approved, pushed since', hint: 'Approved, then the author pushed again', tone: 'accent' },
    'APPROVED, NOT LANDED': { label: 'Approved, not landed', hint: 'Approved with no landing mark yet', tone: 'ok' },
    'WAITING AUTHOR': { label: 'Waiting for the author', hint: 'Changes asked for, nothing pushed since', tone: 'dim' },
    DRAFT: { label: 'Drafts', hint: 'Not ready for review', tone: 'dim' },
};

const DAY = 86400000;

const Row = (p: PrRow) => {
    const t = splitTitle(p.title);
    // Red only for what is due on you: an old draft or a PR waiting on its author isn't late.
    const late = p.due && now.value - p.since > DAY;
    return (
        <a key={p.number} class="pr" href={prUrl(p.number) || undefined} target="_blank" rel="noreferrer">
            <span class="mono accent pr-n">#{p.number}</span>
            <span class="pr-main">
                <span class="pr-title">{t.text}</span>
                <span class="pr-meta">
                    {t.areas.map((a) => (
                        <span key={a} class="tag mono">
                            {a}
                        </span>
                    ))}
                    {t.ref && <span>{t.ref}</span>}
                    {p.author && <span>by {p.author}</span>}
                    {p.verdict && (
                        <span>
                            {p.verdict.toLowerCase()}
                            {p.verdictBy ? ` by ${p.verdictBy}` : ''}
                        </span>
                    )}
                    {p.mark && <span class="chip st-idle">mark: {p.mark}</span>}
                    {p.waiting && (
                        <span class="chip pr-waiting" title={`Not answered by the crew yet: ${p.waiting}`}>
                            unanswered {p.waiting.split(':')[0]} · {ago(p.waitingAt ?? 0, now.value)}
                        </span>
                    )}
                </span>
            </span>
            <span class={`pr-age ${late ? 'bad' : 'dim'}`} title={`since ${new Date(p.since).toLocaleString()}`}>
                {ago(p.since, now.value)}
            </span>
        </a>
    );
};

export function Prs() {
    const due = duePrs.value;
    const list = ui.prAll ? st.prs : due;
    return (
        <div class="stack">
            {Header(
                'Pull requests',
                st.repo
                    ? `${due.length} of ${st.prs.length} open pull requests in ${st.repo} are due for ${coordinator.value ? `the coordinator (${coordinator.value.id})` : 'the coordinator (none running)'}, in the order to handle them; it gets DUE reminders until each is reviewed, marked or merged.`
                    : 'No repository configured: start the hub with CREW_REPO=owner/name.',
                <div class="row-gap wrap">
                    <span class="dim sm">
                        {st.prsSyncedAt > 0 ? `Read from GitHub ${ago(st.prsSyncedAt, now.value)} ago` : 'From webhooks'}
                        {st.prsSyncNote && ` · ${st.prsSyncNote}`}
                    </span>
                    <button class="btn" onClick={() => refresh()} title="Reload from the hub">
                        {Icon('refresh', 15)} Refresh
                    </button>
                </div>,
            )}

            <div class="seg" role="group" aria-label="Show">
                <button aria-pressed={!ui.prAll ? 'true' : 'false'} class={!ui.prAll ? 'on' : ''} onClick={() => (ui.prAll = false)}>
                    Due {due.length}
                </button>
                <button aria-pressed={ui.prAll ? 'true' : 'false'} class={ui.prAll ? 'on' : ''} onClick={() => (ui.prAll = true)}>
                    All open {st.prs.length}
                </button>
            </div>

            {list.length === 0 && (
                <section class="card">
                    <div class="empty-row">
                        {Icon('check', 18)} {st.prs.length === 0 ? 'No open pull requests tracked.' : 'Nothing due. Nice.'}
                    </div>
                </section>
            )}

            {PR_STATUSES.map((status) => {
                const rows = list.filter((p) => p.status === status).sort((a, b) => a.since - b.since);
                if (rows.length === 0) return null;
                const g = GROUP[status] ?? { label: status, hint: '', tone: 'dim' };
                const open = !ui.prClosed.includes(status);
                return (
                    <section key={status} class="card">
                        <button class="group-head" aria-expanded={open ? 'true' : 'false'} onClick={() => togglePrGroup(status)}>
                            <span class={`chev ${open ? 'open' : ''}`}>{Icon('chevron', 16)}</span>
                            <span class={`dot tone-${g.tone}`} />
                            <span class="strong">{g.label}</span>
                            <span class="count">{rows.length}</span>
                            <span class="dim sm grow hide-sm">{g.hint}</span>
                        </button>
                        {open && <div class="pr-list">{rows.map(Row)}</div>}
                    </section>
                );
            })}
        </div>
    );
}
