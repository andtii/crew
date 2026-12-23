import { defineApp, component } from 'sigx';
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/jetbrains-mono/wght.css';
import { st, ui, go, start, stop, now, projectOf, archiveProject } from './store';
import { Icon } from './ui';
import { Nav, TopBar, PageTabs, BottomTabs, Sheet } from './nav';
import { Home } from './views/home';
import { Overview } from './views/overview';
import { Sessions } from './views/sessions';
import { Tasks } from './views/tasks';
import { Prs } from './views/prs';
import { Messages } from './views/messages';
import { MemoryPage } from './views/memory';
import { Secrets } from './views/secrets';
import { Settings } from './views/settings';
import { Fleet } from './views/fleet';
import { Setup } from './views/setup';
import { NewProject } from './views/new';
import { NotifyPanel, SignIn } from './views/notify';
import './style.css';

const AppView = component(({ onMounted, onUnmounted }) => {
    onMounted(start);
    onUnmounted(stop);

    return () => (
        <div class="app">
            {TopBar()}
            {Nav()}
            {PageTabs()}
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
                                {st.hub.update.text} <a href="#/fleet/updates" onClick={(e: Event) => { e.preventDefault(); go('fleet', 'updates'); }}>Updates</a>
                            </span>
                        </div>
                    )}
                    {st.hub && st.pageBuild !== null && st.hub.build !== st.pageBuild && (
                        <div class="error" role="status">
                            <span class="grow">The hub runs {st.hub.build || `installed ${st.hub.version}`} now: reload for its dashboard.</span>
                            <button class="btn sm" onClick={() => location.reload()}>Reload</button>
                        </div>
                    )}
                    {ui.project && !!projectOf(ui.project)?.archived && (
                        <div class="note-bar" role="status">
                            <span class="grow">{projectOf(ui.project)?.name} is archived: nothing starts in it, and its pull requests aren't followed.</span>
                            <button class="btn sm" onClick={() => archiveProject(ui.project, false)}>Bring it back</button>
                        </div>
                    )}
                    {!st.signIn && NotifyPanel()}
                    {st.signIn ? (
                        SignIn()
                    ) : !st.loaded ? (
                        <div class="muted">Reading the hub…</div>
                    ) : (
                        <>
                            {ui.view === 'home' && Home()}
                            {ui.view === 'overview' && Overview(ui.project)}
                            {ui.view === 'sessions' && Sessions()}
                            {ui.view === 'tasks' && Tasks()}
                            {ui.view === 'prs' && Prs()}
                            {ui.view === 'messages' && Messages()}
                            {ui.view === 'memory' && MemoryPage()}
                            {ui.view === 'secrets' && Secrets()}
                            {ui.view === 'settings' && Settings()}
                            {ui.view === 'fleet' && Fleet()}
                            {ui.view === 'setup' && Setup()}
                            {ui.view === 'new' && NewProject()}
                        </>
                    )}
                </div>
            </main>
            {BottomTabs()}
            {Sheet()}
        </div>
    );
});

defineApp(<AppView />).mount('#app');
