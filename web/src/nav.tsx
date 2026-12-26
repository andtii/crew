// The sidebar: Home, each project with its pages, and what all of them share. On tablets and phones
// the same choices are a bar on top (a project picker and its pages) and, on phones, tabs below.

import { reposOf, st, ui, now, agents, openProjects, tasks, repo, placeIn, navOpen, expandProject, type View } from './store';
import { tileOf, pulse, needs, needsOf, loose, peopleOf, cloudsOf, prNote, fleetFull, memoriesOf, NO_PROJECT, type Tile as TileInfo } from './derive';
import { liveness } from './util';
import { push, showPush } from './push';
import { Icon, Tile, To } from './ui';

export const Conn = () => (
    <span class={`conn ${st.connected ? 'on' : 'off'}`}>
        <span class="conn-dot" />
        {st.connected ? 'live' : 'reconnecting'}
    </span>
);

type Page = { view: View; label: string; short: string; note: string; due?: boolean; hint?: string };

/** A project's pages with what is in each ('' = a hub without projects). */
export function pages(project: string): Page[] {
    const pr = prNote(project);
    // As many as the page lists: those on machines and those in the cloud.
    const here = (project || st.projects.length === 0 ? [project] : ['', ...openProjects.value.map((x) => x.row.id)]).flatMap(peopleOf);
    const clouds = here.filter((p) => p.kind === 'cloud').length;
    const open = (project ? st.tasks.filter((t) => (t.project ?? '') === project) : tasks.value).filter((t) => t.status === 'open').length;
    const mems = memoriesOf(project).flatMap((g) => g.items).filter((m) => m.updated > 0 && (project === '' || m.project === project)).length;
    return [
        { view: project ? 'overview' : 'home', label: 'Overview', short: 'Overview', note: '' },
        { view: 'sessions', label: 'Sessions', short: 'Sessions', note: String(here.length), hint: clouds > 0 ? `${here.length - clouds} on machines, ${clouds} in the cloud` : '' },
        { view: 'tasks', label: 'Tasks', short: 'Tasks', note: String(open) },
        { view: 'prs', label: 'Pull requests', short: 'PRs', note: pr.due > 0 ? `${pr.due} due` : pr.open > 0 ? String(pr.open) : '', due: pr.due > 0 },
        { view: 'messages', label: 'Messages', short: 'Messages', note: '' },
        { view: 'memory', label: 'Memory', short: 'Memory', note: String(mems) },
        { view: 'secrets', label: 'Secrets', short: 'Secrets', note: '' },
        ...(project ? [{ view: 'settings' as View, label: 'Settings', short: 'Settings', note: '' }] : []),
    ];
}

const NeedsBadge = () => needs.value.length > 0 && <span class="chip c-bad" title={st.projects.length > 0 ? 'Need you, in any project' : 'Need you'}>{needs.value.length}</span>;

const PageLink = (p: Page, project: string, cls = 'nav-sub') =>
    To(
        { view: p.view, project, title: p.hint || undefined, class: `${cls} ${ui.view === p.view && ui.project === project ? 'on' : ''}`, current: ui.view === p.view && ui.project === project },
        <>
            <span class="grow">{p.label}</span>
            {p.note && <span class={`xs ${p.due ? 'warn' : 'dim'}`}>{p.note}</span>}
        </>,
    );

export function Nav() {
    const some = st.projects.length > 0;
    return (
        <nav class="nav" aria-label="Main">
            <div class="nav-brand">
                <span class="brand">crew</span>
                {Conn()}
            </div>
            {To(
                { view: 'home', class: `nav-item ${ui.view === 'home' ? 'on' : ''}`, current: ui.view === 'home' },
                <>
                    {Icon('home')}
                    <span class="grow">Home</span>
                    {NeedsBadge()}
                </>,
            )}
            {/* A hub without projects works as one: its pages stand here by themselves. */}
            {!some &&
                pages('').slice(1).map((p) =>
                    To(
                        { view: p.view, class: `nav-item ${ui.view === p.view ? 'on' : ''}`, current: ui.view === p.view },
                        <>
                            {Icon(p.view)}
                            <span class="grow">{p.label}</span>
                            {p.note && <span class={`xs ${p.due ? 'warn' : 'dim'}`}>{p.note}</span>}
                        </>,
                    ),
                )}
            <div class="nav-cap">
                <span class="grow">Projects</span>
                {To({ view: 'new', class: 'icon-btn sm', label: 'New project', title: 'New project' }, Icon('plus', 16))}
            </div>
            {!some && <div class="nav-none dim sm">None yet</div>}
            {openProjects.value.map(({ row }) => {
                const here = ui.project === row.id;
                const open = navOpen.ids.includes(row.id);
                const n = needsOf(row.id).length;
                return (
                    <div key={row.id} class="nav-project">
                        <div class="nav-project-row">
                            {To(
                                // Another project opens where you left it; the one you are in goes to its overview.
                                { ...(here ? { view: 'overview' as View, arg: '' } : placeIn(row.id)), project: row.id, class: `nav-item grow ${here ? 'open' : ''}` },
                                <>
                                    {Tile(tileOf(row.id))}
                                    <span class="grow ellipsis">{row.name}</span>
                                    {!here && n > 0 ? <span class="chip c-bad" title="Need you here">{n}</span> : <span class="xs dim">{pulse(row.id)}</span>}
                                </>,
                            )}
                            <button
                                class={`nav-fold ${open ? 'open' : ''}`}
                                aria-expanded={open ? 'true' : 'false'}
                                aria-label={`${open ? 'Hide' : 'Show'} ${row.name}'s pages`}
                                title={`${open ? 'Hide' : 'Show'} its pages`}
                                onClick={() => expandProject(row.id, !open)}
                            >
                                {Icon('chevron', 14)}
                            </button>
                        </div>
                        {open && (
                            <div class="nav-pages" style={`border-color:${tileOf(row.id).color}`}>
                                {pages(row.id).map((p) => PageLink(p, row.id))}
                            </div>
                        )}
                    </div>
                );
            })}
            {(!some || loose.value.length > 0) &&
                To(
                    { view: 'setup', class: `nav-item ${ui.view === 'setup' ? 'on' : ''}`, current: ui.view === 'setup', title: 'Sort what is here into projects' },
                    <>
                        <span class="tile-mark none" aria-hidden="true">?</span>
                        <span class="grow">No project</span>
                        <span class="xs warn">{some ? loose.value.length : 'all'}</span>
                    </>,
                )}
            <div class="nav-cap">{some ? 'Shared by all projects' : 'Machines'}</div>
            {To(
                { view: 'fleet', class: `nav-item ${ui.view === 'fleet' ? 'on' : ''}`, current: ui.view === 'fleet' },
                <>
                    {Icon('fleet')}
                    <span class="grow">Fleet</span>
                    {fleetFull.value && <span class="xs warn">full</span>}
                </>,
            )}
            <div class="nav-foot">
                <button class={`btn full ${push.on ? 'on' : ''}`} onClick={showPush} aria-expanded={push.open ? 'true' : 'false'} title="Notifications for new alerts on this device">
                    {Icon('bell', 16)} {push.on ? 'Notifications on' : 'Notify me'}
                </button>
                {repo.value && (
                    <div>
                        <div class="dim xs">{ui.project && reposOf(ui.project).length > 1 ? 'Main repository' : 'Repository'}</div>
                        <a class="mono xs" href={`https://github.com/${repo.value}`} target="_blank" rel="noreferrer">
                            {repo.value}
                        </a>
                        {ui.project && reposOf(ui.project).length > 1 && To({ view: 'settings', class: 'xs dim block' }, `and ${reposOf(ui.project).length - 1} more`)}
                    </div>
                )}
                {st.publicUrl && (
                    <div>
                        <div class="dim xs">Public address</div>
                        <a class="mono xs" href={st.publicUrl} target="_blank" rel="noreferrer" title="The hub through its Cloudflare tunnel">
                            {st.publicUrl.replace('https://', '')}
                        </a>
                    </div>
                )}
            </div>
        </nav>
    );
}

// ---------- tablets and phones ----------

/** What the picker on top says: the open project, or where you are instead. */
function here(): { tile: TileInfo | null; icon: string; name: string } {
    if (ui.project) return { tile: tileOf(ui.project), icon: '', name: tileOf(ui.project).name };
    if (ui.view === 'fleet') return { tile: null, icon: 'fleet', name: 'Fleet' };
    if (ui.view === 'new') return { tile: null, icon: 'plus', name: 'New project' };
    if (ui.view === 'setup') return { tile: NO_PROJECT, icon: '', name: 'Sort into projects' };
    if (ui.view === 'home') return { tile: null, icon: 'home', name: 'Home' };
    return { tile: null, icon: ui.view, name: st.projects.length > 0 ? 'Every project' : 'crew' };
}

const toggle = (s: 'projects' | 'more') => (ui.sheet = ui.sheet === s ? '' : s);

export function TopBar() {
    const h = here();
    const n = needs.value.length;
    return (
        <header class="topbar">
            <button class="pick" aria-expanded={ui.sheet === 'projects' ? 'true' : 'false'} onClick={() => toggle('projects')}>
                {h.tile ? Tile(h.tile, 26) : Icon(h.icon, 20)}
                <span class="ellipsis">{h.name}</span>
                {Icon('down', 16)}
            </button>
            <span class="grow" />
            {!st.connected && Conn()}
            {n > 0 && To({ view: 'home', class: 'need-you' }, `${n} need${n === 1 ? 's' : ''} you`)}
            <button class={`icon-btn ${push.on ? 'on' : ''}`} onClick={showPush} aria-expanded={push.open ? 'true' : 'false'} aria-label={push.on ? 'Notifications are on' : 'Notify me of new alerts'}>
                {Icon('bell', 18)}
            </button>
        </header>
    );
}

/** A project's pages as a row of tabs (tablets). */
export function PageTabs() {
    if (!ui.project && st.projects.length > 0) return null;
    return (
        <nav class="page-row" aria-label={ui.project ? tileOf(ui.project).name : 'Pages'}>
            {pages(ui.project).map((p) => PageLink(p, ui.project, 'page-tab'))}
        </nav>
    );
}

/** The tabs at the bottom (phones). */
export function BottomTabs() {
    const some = st.projects.length > 0;
    const tab = (view: View, label: string, project = ui.project) =>
        To({ view, project, class: `tab ${ui.view === view && !ui.sheet ? 'on' : ''}`, current: ui.view === view }, label);
    const more = ['messages', 'memory', 'secrets', 'settings'].includes(ui.view) || (!some && ui.view === 'fleet');
    return (
        <nav class="tabbar" aria-label={ui.project ? tileOf(ui.project).name : 'Main'}>
            {ui.project || !some ? (
                <>
                    {tab(ui.project ? 'overview' : 'home', 'Overview')}
                    {tab('sessions', 'Sessions')}
                    {tab('tasks', 'Tasks')}
                    {tab('prs', 'PRs')}
                    <button class={`tab ${ui.sheet === 'more' || more ? 'on' : ''}`} aria-expanded={ui.sheet === 'more' ? 'true' : 'false'} onClick={() => toggle('more')}>
                        More
                    </button>
                </>
            ) : (
                <>
                    {tab('home', 'Home')}
                    {tab('sessions', 'Sessions', '')}
                    {tab('fleet', 'Fleet')}
                </>
            )}
        </nav>
    );
}

export function Sheet() {
    if (!ui.sheet) return null;
    const row = (view: View, project: string, mark: any, name: string, note: string, n: number, on: boolean, arg = '') =>
        To(
            { view, arg, project, class: `sheet-row ${on ? 'on' : ''}`, current: on },
            <>
                {mark}
                <span class="grow">
                    <span class="sheet-name">{name}</span>
                    {note && <span class="sm muted">{note}</span>}
                </span>
                {n > 0 && <span class="chip c-bad">{n}</span>}
            </>,
        );
    const note = (id: string) => {
        const ps = peopleOf(id).filter((p) => p.kind !== 'cloud');
        const w = ps.filter((p) => p.tone === 'ok').length;
        const c = cloudsOf(id).length;
        const parts = [w > 0 ? `${w} working` : '', ps.length - w > 0 ? `${ps.length - w} idle` : '', c > 0 ? `${c} in the cloud` : ''].filter(Boolean);
        return parts.join(', ') || 'nobody here';
    };
    const mark = (icon: string) => <span class="sheet-ic">{Icon(icon, 20)}</span>;
    const live = agents.value.filter((a) => liveness(a, now.value) === 'live').length;
    return (
        <div class={`scrim ${ui.sheet}`} onClick={(e: MouseEvent) => e.target === e.currentTarget && (ui.sheet = '')}>
            <div class="sheet">
                {ui.sheet === 'projects' ? (
                    <>
                        {row('home', '', mark('home'), 'Home', needs.value.length > 0 ? 'What needs you, in any project' : 'Nothing needs you', needs.value.length, ui.view === 'home')}
                        {openProjects.value.map(({ row: p }) => {
                            const at = placeIn(p.id);
                            return row(at.view, p.id, Tile(tileOf(p.id), 30), p.name, note(p.id), needsOf(p.id).length, ui.project === p.id, at.arg);
                        })}
                        {(st.projects.length === 0 || loose.value.length > 0) && row('setup', '', Tile(NO_PROJECT, 30), 'No project', st.projects.length === 0 ? 'Sort what is here into projects' : `${loose.value.length} to place`, 0, ui.view === 'setup')}
                        {row('fleet', '', mark('fleet'), 'Fleet', `Machines and subscriptions${fleetFull.value ? ', full' : `, ${live} live`}`, 0, ui.view === 'fleet')}
                        {row('new', '', mark('plus'), 'New project', '', 0, ui.view === 'new')}
                    </>
                ) : (
                    <>
                        {pages(ui.project).filter((p) => ['messages', 'memory', 'settings'].includes(p.view)).map((p) => row(p.view, ui.project, mark(p.view), p.label, '', 0, ui.view === p.view))}
                        {row('fleet', '', mark('fleet'), 'Fleet', 'Machines and subscriptions', 0, ui.view === 'fleet')}
                    </>
                )}
            </div>
        </div>
    );
}
