// The secret store: what agents may use without seeing it. The values go in here and never come
// back; an agent's use of one waits for you (Home, or this page).

import type { SecretAsk, SecretInfo } from '../api';
import { st, ui, now, sec, safeLine, openStore, lockStore, typeIn, putSecret, removeSecret, decideSecret, projectOf } from '../store';
import { short, tileOf } from '../derive';
import { ago } from '../util';
import { Card, Chip, Header, Icon } from '../ui';

const names = (a: SecretAsk) => a.names.join(', ');

// ---------- the passphrase ----------

/** What stands between you and the store now, or null when it is open. */
function Gate() {
    if (sec.broken) return <div class="note-bar" role="alert"><span class="grow">{sec.broken}</span></div>;
    if (!safeLine()) {
        const there = st.publicUrl ? `${st.publicUrl}/${location.hash}` : '';
        return (
            <div class="note-bar">
                {Icon('lock', 16)}
                <span class="grow">
                    This page came over plain http, where others on the network could read what you type.{' '}
                    {there ? 'Secrets are typed in and allowed at the hub’s https address.' : 'Secrets are typed in and allowed over https (crew hub --tunnel), or on the hub’s own machine at http://localhost.'}
                </span>
                {there && <a class="btn sm primary" href={there}>Open it there</a>}
            </div>
        );
    }
    if (sec.open) return null;
    const isNew = !sec.setUp;
    const short = isNew && sec.pass.length < 12;
    return (
        <form class="secret-form" onSubmit={(e: Event) => { e.preventDefault(); void openStore(isNew); }}>
            {isNew && (
                <div class="muted sm">
                    Choose a passphrase for the store. It protects every secret, and tells you from an agent: agents know the crew token, so without it one could allow itself. The hub doesn’t keep it, and nobody can bring it back: if you lose it, the secrets have to be typed in again.
                </div>
            )}
            <div class="row-gap wrap">
                <label class="field grow">
                    {isNew ? 'New passphrase, at least 12 characters' : 'Passphrase of the secret store'}
                    <input type="password" name="passphrase" autoComplete={isNew ? 'new-password' : 'current-password'} model={() => sec.pass} />
                </label>
                {isNew && (
                    <label class="field grow">
                        The same again
                        <input type="password" name="passphrase-again" autoComplete="new-password" model={() => sec.again} />
                    </label>
                )}
                <button class="btn primary end" type="submit" disabled={sec.busy || !sec.pass || short || (isNew && !sec.again)}>{isNew ? 'Set up the store' : 'Unlock'}</button>
            </div>
            {!isNew && (
                <div class="dim xs">
                    Unlocked in this tab for 12 hours, or until the hub restarts.{sec.since > 0 && ` Set up ${new Date(sec.since).toLocaleString()}.`} If you didn’t set it up, or lost the passphrase: delete secrets.json and secrets.json.prev beside the hub’s data, and set it up again here.
                </div>
            )}
        </form>
    );
}

// ---------- typing one in ----------

function ValueForm(fixed: string) {
    return (
        <form class="secret-form" onSubmit={(e: Event) => { e.preventDefault(); void putSecret(); }}>
            <div class="fields">
                {!fixed && (
                    <label class="field">
                        Name
                        <input class="mono" placeholder="GITHUB_TOKEN" autoComplete="off" spellCheck={false} model={() => sec.name} />
                    </label>
                )}
                <label class="field">
                    Note, which agents see (optional)
                    <input placeholder="what it may do, when it expires" autoComplete="off" model={() => sec.note} />
                </label>
            </div>
            <label class="field">
                {fixed ? `The value of ${fixed}` : 'Value'}
                <textarea class="hidden-value mono" rows={2} autoComplete="off" autocapitalize="off" spellCheck={false} model={() => sec.value} />
            </label>
            <div class="row-gap">
                <button class="btn primary" type="submit" disabled={sec.busy || !sec.value.trim() || !sec.name.trim()}>Save it</button>
                <button class="btn ghost" type="button" onClick={() => typeIn('')}>Cancel</button>
            </div>
        </form>
    );
}

// ---------- what an agent asks (Home has these as rows too) ----------

export const AskTitle = (a: SecretAsk) => (a.kind === 'value' ? `${short(a.from)} needs ${names(a)}` : `${short(a.from)} wants to use ${names(a)}`);

export const AskText = (a: SecretAsk) => (
    <>
        {a.why && <div>{a.why}</div>}
        {a.kind === 'use' && (
            <>
                <div class="code mono sm secret-cmd">{a.command}</div>
                <div class="xs dim">{a.where}. This, and its name, is what the agent says; the command gets the value.</div>
            </>
        )}
        {a.kind === 'value' && <div class="xs dim">Kept encrypted on the hub. The agent can give it to a command when you allow that; crew keeps it out of what the agent reads.</div>}
    </>
);

export function AskBody(a: SecretAsk) {
    if (ui.secretAsk !== a.id) return null;
    const gate = Gate();
    if (gate) return gate;
    return a.kind === 'value' ? ValueForm(a.names[0]) : null;
}

export function AskButtons(a: SecretAsk) {
    const here = ui.secretAsk === a.id;
    const start = () => {
        ui.secretAsk = a.id;
        if (a.kind === 'value') typeIn(`ask:${a.id}`, a.project, a.names[0]);
    };
    const no = <button class="btn ghost" disabled={sec.busy} onClick={() => (sec.open ? void decideSecret(a.id, 'no') : start())}>No</button>;
    if (a.kind === 'value') {
        return (
            <>
                <button class={`btn ${here ? '' : 'primary'}`} aria-expanded={here ? 'true' : 'false'} onClick={() => (here ? (typeIn(''), (ui.secretAsk = 0)) : start())}>{here ? 'Close' : 'Type it in'}</button>
                {no}
            </>
        );
    }
    if (!sec.open || !safeLine()) {
        return <button class="btn primary" aria-expanded={here ? 'true' : 'false'} onClick={() => (here ? (ui.secretAsk = 0) : start())}>{here ? 'Close' : 'Unlock to decide'}</button>;
    }
    return (
        <>
            <button class="btn primary" disabled={sec.busy} onClick={() => void decideSecret(a.id, 'once')}>Allow once</button>
            <button class="btn" disabled={sec.busy} title={`Any command of ${short(a.from)} may use ${names(a)}, until it ends or for 12 hours`} onClick={() => void decideSecret(a.id, 'session')}>For its session</button>
            {no}
        </>
    );
}

// ---------- the page ----------

const HOW: Record<string, string> = { once: 'allowed once', session: 'allowed for its session', again: 'by its session’s permission' };
const what = (a: SecretAsk) => (a.status === 'allowed' ? HOW[a.how] ?? 'allowed' : a.status === 'given' ? 'typed in' : a.status === 'denied' ? 'said no' : 'no longer asked');

function Row(s: SecretInfo) {
    const id = `${s.project}/${s.name}`;
    return (
        <tr key={id}>
            <th scope="row">
                <span class="mono">{s.name}</span>
                {s.note && <span class="xs dim block">{s.note}</span>}
            </th>
            <td class="muted">{s.uses > 0 ? `${s.uses} time${s.uses === 1 ? '' : 's'}, ${ago(s.usedAt, now.value)} ago by ${short(s.usedBy)}` : 'not used yet'}</td>
            <td class="muted">{ago(s.at, now.value)} ago</td>
            <td>
                {sec.removing === id ? (
                    <div class="row-gap wrap">
                        <button class="btn sm danger" disabled={sec.busy} onClick={() => void removeSecret(s.project, s.name)}>Delete {s.name}</button>
                        <button class="btn sm ghost" onClick={() => (sec.removing = '')}>Keep it</button>
                    </div>
                ) : (
                    <div class="row-gap wrap">
                        <button class="btn sm" disabled={!sec.open} onClick={() => typeIn(id, s.project, s.name, s.note)}>New value</button>
                        <button class="btn sm ghost" disabled={!sec.open} onClick={() => (sec.removing = id)}>Delete</button>
                    </div>
                )}
            </td>
        </tr>
    );
}

export function Secrets() {
    const p = projectOf(ui.project);
    const mine = sec.list.filter((s) => s.project === ui.project).sort((a, b) => a.name.localeCompare(b.name));
    const asks = st.secretAsks.filter((a) => a.project === ui.project);
    const open = asks.filter((a) => a.status === 'open').sort((a, b) => a.at - b.at);
    const past = asks.filter((a) => a.status !== 'open').sort((a, b) => b.endedAt - a.endedAt);
    const gate = Gate();
    const typing = sec.adding === 'new' || (sec.adding.includes('/') && !sec.adding.startsWith('ask:'));
    return (
        <div class="stack">
            {Header(
                p ? `${p.name} secrets` : 'Secrets',
                'Keys and passwords the agents may use without seeing them. Each use waits for you.',
                sec.open && (
                    <>
                        <button class="btn" disabled={sec.busy} title="Locks it in every browser, and ends the sessions’ permissions" onClick={() => void lockStore()}>{Icon('lock', 16)} Lock</button>
                        <button class="btn primary" onClick={() => typeIn('new', ui.project)}>{Icon('plus', 16)} Add a secret</button>
                    </>
                ),
                p ? { of: tileOf(p.id) } : undefined,
            )}
            {!sec.loaded && <div class="muted">Reading the store…</div>}
            {sec.loaded && gate && <section class="card pad" aria-label="Unlock the store">{gate}</section>}
            {sec.open && typing && <section class="card pad" aria-label="Type in a secret">{ValueForm(sec.adding === 'new' ? '' : sec.name)}</section>}
            {open.length > 0 && Card({ title: 'Waiting for you', count: open.length, id: 'sec-ask' }, (
                <div>
                    {open.map((a) => (
                        <div key={a.id} class="need">
                            <div class="need-body">
                                <div class="need-title"><span class="strong">{AskTitle(a)}</span></div>
                                <div class="muted need-text">{AskText(a)}</div>
                                {!gate && AskBody(a)}
                            </div>
                            <span class="sm dim need-age">{ago(a.at, now.value)}</span>
                            <div class="need-acts">{AskButtons(a)}</div>
                        </div>
                    ))}
                </div>
            ))}
            {sec.loaded && sec.setUp && Card({ title: 'In the store', count: mine.length || '', id: 'sec-list' }, mine.length === 0 ? (
                <div class="empty-row plain-empty">Nothing yet. Add one, or let an agent ask: it runs crew secret ask, and you type the value in here.</div>
            ) : (
                <div class="table-scroll">
                    <table class="grid-table">
                        <thead><tr><th scope="col">Name</th><th scope="col">Used</th><th scope="col">Typed in</th><th scope="col"><span class="sr-only">Change it</span></th></tr></thead>
                        <tbody>{mine.map(Row)}</tbody>
                    </table>
                </div>
            ))}
            {past.length > 0 && Card({ title: 'The last day', id: 'sec-past' }, (
                <div>
                    {past.slice(0, 30).map((a) => (
                        <div key={a.id} class="secret-past">
                            <span class="mono sm">{names(a)}</span> <span class="muted">{short(a.from)}, {what(a)}, {ago(a.endedAt, now.value)} ago</span>
                            {a.status === 'denied' && <> {Chip('bad', 'no')}</>}
                            {a.command && <div class="mono xs dim ellipsis" title={a.command}>{a.command}</div>}
                        </div>
                    ))}
                </div>
            ))}
        </div>
    );
}
