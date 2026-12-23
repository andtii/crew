// Updating the hub and the runners from the repository's GitHub releases (src/hubupdate.velt).

import type { Runner, UpdateInfo } from '../api';
import { st, now, upd, checkReleases, installRelease, rollbackHub, updateRunners } from '../store';
import { ago } from '../util';
import { Card } from '../ui';

const PHASE: Record<UpdateInfo['phase'], { label: string; tone: string }> = {
    '': { label: '', tone: '' },
    downloading: { label: 'Downloading', tone: 'st-working' },
    checking: { label: 'Checking', tone: 'st-working' },
    testing: { label: 'Trying it', tone: 'st-working' },
    restarting: { label: 'Restarting', tone: 'st-working' },
    done: { label: 'Updated', tone: 'st-working' },
    failed: { label: 'Failed', tone: 'st-failed' },
    'rolled-back': { label: 'Rolled back', tone: 'st-failed' },
};

const busyPhase = (u: UpdateInfo | null) => !!u && ['downloading', 'checking', 'testing', 'restarting'].includes(u.phase) && now.value - u.at < 900000;

// The version a runner runs, as its build tag ('installed 0.3.1' when it runs the installed binary).
export const runnerBuild = (r: Runner) => (r.version === undefined ? 'older' : r.build ? r.build : `installed ${r.version}`);

// A runner's update line and button, for its box in Fleet > Runners.
export function RunnerUpdate(r: Runner) {
    const h = st.hub;
    const up = now.value - r.lastSeen < 90000;
    const behind = !!h?.dist && r.build !== h.dist;
    return (
        <div class="row-gap wrap sm">
            <span class="dim">crew</span>
            <span class="mono">{runnerBuild(r)}</span>
            {r.version !== undefined && !r.supervised && <span class="chip st-idle" title="Install crew there again once (install.ps1 -RunRunner / install.sh --run-runner) to update it from here">not supervised</span>}
            {r.update && (
                <span class="dim" title={r.updateAt ? new Date(r.updateAt).toLocaleString() : ''}>
                    {r.update}
                    {r.updateAt ? ` · ${ago(r.updateAt, now.value)} ago` : ''}
                </span>
            )}
            {up && behind && r.supervised && (
                <span class="push row-gap">
                    <button class="btn sm" disabled={!!upd.busy} onClick={() => updateRunners(r.name)} title="Once it runs no sessions">
                        Update to {h?.dist}
                    </button>
                    <button class="btn sm" disabled={!!upd.busy} onClick={() => updateRunners(r.name, true)} title="Stops its sessions; crew resumes them after">
                        Now
                    </button>
                </span>
            )}
        </div>
    );
}

export function Updates() {
    const h = st.hub;
    if (!h) return null;
    const u = h.update;
    const busy = busyPhase(u);
    const running = h.build || `installed ${h.version}`;
    const behind = st.runners.filter((r) => now.value - r.lastSeen < 90000 && r.supervised && h.dist && r.build !== h.dist);
    const history = [...h.updates].reverse().slice(0, 5);
    return Card(
        {
            title: 'Updates',
            count: `hub runs ${running}`,
            id: 'fl-updates',
            right: (
                <button class="btn sm" onClick={checkReleases} disabled={!!upd.busy} title="Read the repository's releases now (the hub does every 6 hours)">
                    {upd.busy === 'check' ? 'Checking…' : 'Check for releases'}
                </button>
            ),
        },
        <div class="stack">
            {!h.supervised && (
                <div class="error" role="status">
                    <span class="grow">
                        This hub doesn't run under <span class="mono">crew supervise</span>, which restarts it into an update and undoes a bad one. Install it again once on the hub
                        machine (<span class="mono">install.ps1 -RunHub</span> / <span class="mono">install.sh --run-hub</span>) to update from here.
                    </span>
                </div>
            )}

            {u && u.phase && (now.value - u.at < 86400000 || busy) && (
                <div class="box">
                    <div class="row-gap wrap">
                        <span class={`chip ${PHASE[u.phase].tone}`}>{PHASE[u.phase].label}</span>
                        <span class="mono strong">{u.tag}</span>
                        <span class="dim sm push">
                            {ago(u.at, now.value)} ago
                            {u.by ? ` · ${u.by}` : ''}
                        </span>
                    </div>
                    <div class="sm" style="margin-top:6px">{u.text}</div>
                </div>
            )}

            <div>
                <div class="dim xs" style="margin-bottom:4px">
                    Releases{h.releasesRepo ? ` of ${h.releasesRepo}` : ''}{h.releasesAt ? ` · read ${ago(h.releasesAt, now.value)} ago` : ''}
                    {h.releasesNote ? ` · ${h.releasesNote}` : ''}
                </div>
                {h.releases.length === 0 ? (
                    <div class="empty-row">No releases known yet. Push a version tag (git tag v0.3.2 && git push origin v0.3.2) and Check for releases.</div>
                ) : (
                    h.releases.slice(0, 6).map((r) => {
                        const current = r.tag === h.build;
                        return (
                            <div key={r.tag} class="row-gap wrap box">
                                <span class="mono strong">{r.tag}</span>
                                {r.latest && <span class="chip st-working">latest</span>}
                                {r.prerelease && <span class="chip st-idle">prerelease</span>}
                                {current && <span class="chip st-working">running</span>}
                                <span class="dim sm">{r.publishedAt ? new Date(r.publishedAt).toLocaleString() : ''}</span>
                                <span class="push">
                                    {!current && (
                                        <button class={`btn sm ${r.latest ? 'primary' : ''}`} disabled={busy || !!upd.busy || !h.supervised} onClick={() => installRelease(r.tag)}>
                                            {upd.busy === r.tag ? 'Starting…' : 'Install on the hub'}
                                        </button>
                                    )}
                                </span>
                            </div>
                        );
                    })
                )}
            </div>

            <div class="row-gap wrap">
                {h.previous && (
                    <button class="btn sm" disabled={busy || !!upd.busy} onClick={rollbackHub} title="Restart the hub on the version the last update replaced">
                        Roll the hub back to {h.previous}
                    </button>
                )}
                {h.dist && behind.length > 0 && (
                    <button class="btn sm" disabled={!!upd.busy} onClick={() => updateRunners('all')} title="Each once it runs no sessions">
                        Update {behind.length} runner{behind.length === 1 ? '' : 's'} to {h.dist}
                    </button>
                )}
                <span class="dim sm push">{h.dist ? `Runners get ${h.dist} from the hub` : 'The hub hands out no release yet: runners update after the hub does'}</span>
            </div>

            {history.length > 0 && (
                <div>
                    <div class="dim xs" style="margin-bottom:4px">History</div>
                    {history.map((x) => (
                        <div key={`${x.at}`} class="row-gap wrap sm">
                            <span class={`chip ${x.outcome === 'installed' ? 'st-working' : 'st-failed'}`}>{x.outcome}</span>
                            <span class="mono">
                                {x.from || '?'} → {x.to}
                            </span>
                            <span class="dim grow">{x.text}</span>
                            <span class="dim">{ago(x.at, now.value)} ago</span>
                        </div>
                    ))}
                </div>
            )}
        </div>,
    );
}
