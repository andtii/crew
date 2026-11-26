import { defineApp, component } from 'sigx';
import { st, ui, go, start, stop, toggleNotify, unackedAlerts, activeSessions, openTasks, duePrs, agents, now, coordinator, type View } from './store';
import { liveness } from './util';
import { Icon } from './ui';
import { Overview } from './views/overview';
import { Sessions } from './views/sessions';
import { Tasks } from './views/tasks';
import { Prs } from './views/prs';
import { Fleet } from './views/fleet';
import './style.css';

const NAV: { view: View; label: string; short: string }[] = [
    { view: 'overview', label: 'Overview', short: 'Home' },
    { view: 'sessions', label: 'Sessions', short: 'Sessions' },
    { view: 'tasks', label: 'Tasks', short: 'Tasks' },
    { view: 'prs', label: 'Pull requests', short: 'PRs' },
    { view: 'fleet', label: 'Fleet', short: 'Fleet' },
];

// The count beside each item: a badge when it needs you (or nobody handles it), plain text otherwise.
function badge(v: View): { text: string; tone: string } {
    switch (v) {
        case 'overview': {
            const n = unackedAlerts.value.length;
            return { text: n ? String(n) : '', tone: unackedAlerts.value.some((a) => a.severity === 'critical') ? 'bad' : 'warn' };
        }
        case 'sessions':
            return { text: activeSessions.value.length ? `${activeSessions.value.length} running` : '', tone: '' };
        case 'tasks':
            return { text: `${openTasks.value.length} open`, tone: '' };
        case 'prs':
            // Due PRs are the coordinator's: a plain count while one runs, a warning when none does.
            return { text: duePrs.value.length ? `${duePrs.value.length} due` : '', tone: coordinator.value ? '' : 'warn' };
        case 'fleet': {
            const live = agents.value.filter((a) => liveness(a, now.value) === 'live').length;
            return { text: `${live}/${agents.value.length} live`, tone: '' };
        }
    }
}

const Conn = () => (
    <span class={`conn ${st.connected ? 'on' : 'off'}`}>
        <span class="conn-dot" />
        {st.connected ? 'live' : 'reconnecting'}
    </span>
);

const AppView = component(({ onMounted, onUnmounted }) => {
    onMounted(start);
    onUnmounted(stop);

    return () => (
        <div class="app">
            <header class="topbar">
                <span class="brand">crew</span>
                {Conn()}
                <button class={`icon-btn push ${st.notify ? 'on' : ''}`} onClick={toggleNotify} aria-label={st.notify ? 'Turn notifications off' : 'Notify me of new alerts'}>
                    {Icon('bell', 18)}
                </button>
            </header>

            <nav class="nav" aria-label="Main">
                <div class="nav-brand">
                    <span class="brand">crew</span>
                    {Conn()}
                </div>
                {NAV.map((n) => {
                    const b = badge(n.view);
                    const on = ui.view === n.view;
                    return (
                        <a
                            key={n.view}
                            href={`#/${n.view}`}
                            class={`nav-item ${on ? 'on' : ''}`}
                            aria-current={on ? 'page' : undefined}
                            onClick={(e: Event) => {
                                e.preventDefault();
                                go(n.view);
                            }}
                        >
                            {Icon(n.view, 20)}
                            <span class="nav-label">{n.label}</span>
                            <span class="nav-short">{n.short}</span>
                            {b.text && <span class={`nav-badge ${b.tone ? `tone-${b.tone}` : ''}`}>{b.text}</span>}
                        </a>
                    );
                })}
                <div class="nav-foot">
                    <button class={`btn full ${st.notify ? 'on' : ''}`} onClick={toggleNotify} title="Browser notifications for new alerts">
                        {Icon('bell', 16)} {st.notify ? 'Notifications on' : 'Notify me'}
                    </button>
                    {st.repo && (
                        <div>
                            <div class="dim xs">Repository</div>
                            <a class="mono sm" href={`https://github.com/${st.repo}`} target="_blank" rel="noreferrer">
                                {st.repo}
                            </a>
                        </div>
                    )}
                    {st.publicUrl && (
                        <div>
                            <div class="dim xs">Public address</div>
                            <a class="mono sm" href={st.publicUrl} target="_blank" rel="noreferrer" title="The hub through its Cloudflare tunnel">
                                {st.publicUrl.replace('https://', '')}
                            </a>
                        </div>
                    )}
                </div>
            </nav>

            <main class={`main view-${ui.view}`}>
                <div class="container">
                    {st.error && (
                        <div class="error" role="alert">
                            <span class="grow">{st.error}</span>
                            <button class="icon-btn sm" aria-label="Dismiss" onClick={() => (st.error = '')}>
                                {Icon('x', 14)}
                            </button>
                        </div>
                    )}
                    {st.hub && st.hub.update && ['downloading', 'checking', 'testing', 'restarting'].includes(st.hub.update.phase) && now.value - st.hub.update.at < 900000 && (
                        <div class="error" role="status">
                            <span class="grow">
                                {st.hub.update.text} <a href="#/fleet" onClick={(e: Event) => { e.preventDefault(); go('fleet'); }}>Updates</a>
                            </span>
                        </div>
                    )}
                    {st.hub && st.pageBuild !== null && st.hub.build !== st.pageBuild && (
                        <div class="error" role="status">
                            <span class="grow">The hub runs {st.hub.build || `installed ${st.hub.version}`} now: reload for its dashboard.</span>
                            <button class="btn sm" onClick={() => location.reload()}>Reload</button>
                        </div>
                    )}
                    {ui.view === 'overview' && Overview()}
                    {ui.view === 'sessions' && Sessions()}
                    {ui.view === 'tasks' && Tasks()}
                    {ui.view === 'prs' && Prs()}
                    {ui.view === 'fleet' && Fleet()}
                </div>
            </main>
        </div>
    );
});

defineApp(<AppView />).mount('#app');
