// Fleet's first tab: machines and subscriptions belong to you; how the projects share them.

import type { Runner } from '../api';
import { st, now, openProjects, checkUsage, checking, checkReleases, upd, forgetRunner, archiveProject, liveRunners, memoryRef } from '../store';
import { accounts, chars, fits, isUp, runningOn, shareOn, tileOf } from '../derive';
import { ago, gb, osLabel } from '../util';
import { Card, Chip, Tile, To } from '../ui';

const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });

function Now(r: Runner) {
    const m = r.machine;
    if (!m) return <span class="dim">it hasn’t reported yet</span>;
    const diskLeft = m.diskTotal > 0 ? m.diskAvail / m.diskTotal : 1;
    const hot = m.cpu >= 0.9 || diskLeft < 0.1;
    const parts = [m.cpu >= 0 ? `CPU ${Math.round(m.cpu * 100)}%` : '', m.diskTotal > 0 ? (diskLeft < 0.1 ? `disk ${Math.round(diskLeft * 100)}% free` : `${Math.round(m.diskAvail / 1073741824)} GB disk free`) : ''].filter(Boolean);
    return (
        <>
            <span class={`block ${hot ? 'bad' : ''}`}>{parts.join(', ')}</span>
            {m.memTotal > 0 && <span class="xs dim">{gb(m.memAvail).replace(/\.\dG/, '')} GB memory free</span>}
        </>
    );
}

export function Shares() {
    const projects = openProjects.value;
    const some = projects.length > 0;
    // A machine under an old name: gone for a day, with nothing running.
    const rows = [...st.runners].sort((a, b) => Number(isUp(b)) - Number(isUp(a)) || a.name.localeCompare(b.name));
    const loose = some && rows.some((r) => runningOn('', r.name) > 0);
    const subs = accounts();
    const owner = st.memories.find((m) => m.name === 'owner' && !m.project);
    const archived = st.projects.filter((p) => p.row.archived);
    const h = st.hub;
    const behind = st.runners.filter((r) => isUp(r) && r.supervised && h?.dist && r.build !== h.dist).length;
    const latest = h?.releases?.find((r) => r.latest)?.tag ?? '';

    const Cell = (project: string, r: Runner) => {
        const n = runningOn(project, r.name);
        const keep = shareOn(project, r.name);
        if (!isUp(r) && n === 0) return <td key={project} class="dim">–</td>;
        const over = keep > 0 && n > keep;
        return (
            <td key={project}>
                {keep > 0 ? <><span class={`strong ${over ? 'warn' : ''}`}>{n}</span> of {keep}</> : n > 0 ? <><span class="strong">{n}</span><span class="xs dim block">none kept</span></> : <span class="dim">none kept</span>}
                {over && <span class="xs warn block">{n - keep} borrowed</span>}
            </td>
        );
    };

    return (
        <>
            {Card(
                { title: 'Machines', id: 'fs-m', right: <span class="sm muted">{some ? 'Running sessions, of the share each project keeps' : 'Running sessions'}</span> },
                <>
                    {rows.length === 0 ? (
                        <div class="empty-row plain-empty">No machines yet. On one: <span class="mono">crew runner --root ~/code</span></div>
                    ) : (
                        <div class="table-scroll">
                            <table class="grid-table shares">
                                <thead>
                                    <tr>
                                        <th scope="col">Machine</th>
                                        {some ? projects.map((p) => <th key={p.row.id} scope="col"><span class="row-gap tight">{Tile(tileOf(p.row.id), 16)} {p.row.name}</span></th>) : <th scope="col">Sessions</th>}
                                        {loose && <th scope="col">No project</th>}
                                        <th scope="col">Room</th>
                                        <th scope="col">Right now</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map((r) => {
                                        const up = isUp(r);
                                        const m = r.machine;
                                        const most = fits(r);
                                        return (
                                            <tr key={r.name}>
                                                <th scope="row">
                                                    <span class={`mono block ${up ? '' : 'muted'}`}>{r.name}</span>
                                                    <span class="xs dim">{osLabel(r.os)}{m && m.cores > 0 ? `, ${m.cores} cores` : ''}{m && m.memTotal > 0 ? `, ${Math.round(m.memTotal / 1073741824)} GB` : ''}</span>
                                                </th>
                                                {some ? projects.map((p) => Cell(p.row.id, r)) : <td><span class="strong">{runningOn('', r.name)}</span></td>}
                                                {loose && <td>{runningOn('', r.name) || <span class="dim">–</span>}</td>}
                                                <td>
                                                    {!up ? Chip('off', `not seen for ${ago(r.lastSeen, now.value)}`) : !m || m.room < 0 ? Chip('ok', 'up') : m.room === 0 ? Chip('warn', m.maxSessions > 0 ? `full at ${most}` : 'full') : Chip('ok', `for about ${m.room}`)}
                                                </td>
                                                <td>{up ? Now(r) : <button class="btn sm" onClick={() => forgetRunner(r.name)}>Remove</button>}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                    {some && (
                        <div class="card-note">
                            A project may borrow what others leave unused. When the owner of a share needs it back, the borrower starts nothing new there. Change a share in {projects.map((p, i) => <span key={p.row.id}>{i === 0 ? '' : i === projects.length - 1 ? ' or ' : ', '}{To({ view: 'settings', project: p.row.id }, `${p.row.name}’s settings`)}</span>)}.
                        </div>
                    )}
                </>,
            )}
            {Card(
                {
                    title: 'Subscriptions', id: 'fs-s',
                    right: <button class="btn sm" onClick={checkUsage} disabled={checking.on} title="Asks each one how much is left (free, no model call)">{checking.on ? 'Checking…' : 'Check usage now'}</button>,
                },
                subs.length === 0 ? (
                    <div class="empty-row plain-empty">None reported yet.</div>
                ) : (
                    <div class="table-scroll">
                        <table class="grid-table subs">
                            <thead>
                                <tr><th scope="col">Account</th><th scope="col">Used this week</th><th scope="col">Resets</th><th scope="col">Sessions</th>{some && <th scope="col">May be used by</th>}</tr>
                            </thead>
                            <tbody>
                                {subs.map((s) => {
                                    const pct = Math.round(s.used * 100);
                                    const hot = pct >= 90;
                                    const run = [...s.running.entries()].filter(([, n]) => n > 0);
                                    const all = run.reduce((n, [, k]) => n + k, 0);
                                    const clouds = [...s.cloud.values()].reduce((n, k) => n + k, 0);
                                    const may = projects.filter((p) => p.row.profiles.length === 0 || p.row.profiles.includes(s.name));
                                    return (
                                        <tr key={s.name}>
                                            <th scope="row" class="mono">{s.name}</th>
                                            <td>
                                                {s.used < 0 ? (
                                                    <span class="dim">{s.states.every((x) => x === 'logged out') ? 'signed out' : 'not known'}</span>
                                                ) : (
                                                    <span class="use">
                                                        <span class="use-bar"><span class={hot ? 'hot' : ''} style={`width:${Math.min(100, pct)}%`} /></span>
                                                        <span class={`strong num ${hot ? 'bad' : ''}`}>{pct}%</span>
                                                    </span>
                                                )}
                                            </td>
                                            <td>{s.resetsAt > now.value ? `${day(s.resetsAt)}, in ${Math.round((s.resetsAt - now.value) / 3600000)}h` : <span class="dim">–</span>}</td>
                                            <td>
                                                {run.length === 0 ? (
                                                    <span class="dim">nobody</span>
                                                ) : (
                                                    <>
                                                        <span class="block"><span class="strong">{all}</span>{clouds > 0 && `, ${clouds} of them in the cloud`}</span>
                                                        {some && <span class="sm muted block">{run.map(([p, n]) => `${n} ${tileOf(p).name}${s.cloud.get(p) ? ` (${s.cloud.get(p)} cloud)` : ''}`).join(', ')}</span>}
                                                    </>
                                                )}
                                            </td>
                                            {some && <td>{may.length === projects.length ? 'every project' : may.length === 0 ? 'nobody' : may.map((p) => p.row.name).join(', ')}</td>}
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                ),
            )}
            <div class="two">
                {Card(
                    { title: 'Versions', id: 'fs-v' },
                    <div class="box side-by">
                        <span class="sm muted grow">
                            {h ? `The hub runs ${h.build || `installed ${h.version}`}${latest && latest !== h.build ? `; ${latest} is out` : ''}. ${behind > 0 ? `${behind} of ${liveRunners.value.length} machines are behind it.` : ''}` : ''}
                            {some ? ' It updates for every project at once.' : ''}
                        </span>
                        <span class="row-gap">
                            <button class="btn sm" onClick={checkReleases} disabled={upd.busy !== ''}>{upd.busy === 'check' ? 'Checking…' : 'Check for releases'}</button>
                            {To({ view: 'fleet', arg: 'updates', class: 'btn sm' }, 'Updates')}
                        </span>
                    </div>,
                )}
                {Card(
                    { title: some ? 'What every project knows about you' : 'What the sessions know about you', id: 'fs-o' },
                    <div class="box side-by">
                        <span class="sm muted grow">The owner memory: what the coordinators may decide for you and what stays yours. {owner ? `${chars(owner.text.length)} characters.` : 'Not written yet.'}</span>
                        {owner && (
                            To({ view: 'memory', arg: memoryRef({ name: 'owner' }), project: projects[0]?.row.id ?? '', class: 'btn sm' }, 'Open')
                        )}
                    </div>,
                )}
            </div>
            {archived.length > 0 &&
                Card(
                    { title: 'Archived projects', count: archived.length, id: 'fs-a' },
                    <div>
                        {archived.map((p) => (
                            <div key={p.row.id} class="line">
                                {Tile(tileOf(p.row.id))}
                                <span class="grow">{p.row.name} <span class="sm dim">for {ago(p.row.archived, now.value)}</span></span>
                                <button class="btn sm" onClick={() => archiveProject(p.row.id, false)}>Bring it back</button>
                            </div>
                        ))}
                    </div>,
                )}
        </>
    );
}

