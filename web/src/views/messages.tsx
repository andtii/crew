// What a project's sessions say to each other, what came in from other projects, and who a message
// reaches.

import type { CrewEvent } from '../api';
import { st, ui, now, said, pmsg, sendToProject, projectOf, coordinatorOf, openProjects, endGroup } from '../store';
import { tileOf, short, audience, reachOf } from '../derive';
import { ago } from '../util';
import { Icon, Card, Header, Seg, Tile, To, Chip } from '../ui';
import { Markdown } from '../markdown';

/** Came from, or went to, another project. */
const outside = (e: CrewEvent) => e.origin !== undefined && e.origin !== (e.project ?? '');

const plain = (e: CrewEvent) => e.text.replace(/^\[from [^\]]*\]\s*/, '');

export function MessageRow(e: CrewEvent) {
    const out = outside(e);
    const sent = out && e.origin === ui.project && !!ui.project; // this project's coordinator wrote it to another
    const other = out ? tileOf(sent ? e.project : e.origin) : null;
    const text = e.kind === 'handoff' ? plain(e).replace(`${e.from} handed`, 'Handed').replace(/ to (\S+) \(/, (_, a) => ` to ${short(a)} (`) : plain(e);
    return (
        <article key={e.seq} class={`msg ${out ? 'out' : ''}`}>
            <div class="row-gap wrap tight-gap">
                {other && Tile(other, 18)}
                <span class="mono sm strong" title={e.from}>{short(e.from)}</span>
                <span class="sm dim">to</span>
                <span class="mono sm">{sent && e.to === 'coordinator' ? `${other?.name}’s coordinator` : audience(e.to, e.project)}</span>
                {out && !sent && Chip('info', e.origin ? `from ${e.to === 'coordinator' ? `the ${tileOf(e.origin).name} coordinator` : tileOf(e.origin).name}` : 'from outside the projects')}
                {sent && Chip('info', `sent to ${other?.name}`)}
                {e.kind === 'handoff' && Chip('off', 'handover')}
                {!ui.project && st.projects.length > 0 && !out && e.project && Chip('off', tileOf(e.project).name)}
                <span class="xs dim push" title={new Date(e.at).toLocaleString()}>{ago(e.at, now.value)}</span>
            </div>
            <div class="msg-text">{Markdown(text)}</div>
        </article>
    );
}

export function Messages() {
    const project = ui.project;
    const p = projectOf(project);
    const name = p?.name ?? '';
    const color = p ? tileOf(project).color : 'var(--accent)';
    const mine = said.project === project ? said.list : [];
    const list = [...mine].reverse().filter((e) => ui.msgFilter === 'all' || (ui.msgFilter === 'handoff' ? e.kind === 'handoff' : outside(e)));
    const reach = reachOf(project);
    const lead = coordinatorOf(project);
    const n = (k: number) => `${k} session${k === 1 ? '' : 's'}`;

    // Who can be written to: the coordinator, everyone, each machine's, the cloud's.
    const hosts = [...new Set(reach.filter((a) => !a.tags.includes('cloud')).map((a) => a.host).filter(Boolean))].sort();
    const clouds = reach.filter((a) => a.tags.includes('cloud')).length;
    const targets: { to: string; label: string; n: number }[] = [
        ...(lead || (p?.coordinator ?? '') !== '' ? [{ to: 'coordinator', label: 'Coordinator', n: 1 }] : []),
        { to: 'all', label: name ? `Everyone in ${name}` : 'Everyone', n: reach.length },
        ...(hosts.length > 1 || clouds > 0 ? hosts.map((h) => ({ to: `machine:${h}`, label: `On ${h}`, n: reach.filter((a) => a.host === h && !a.tags.includes('cloud')).length })) : []),
        ...(clouds > 0 ? [{ to: 'tag:cloud', label: 'In the cloud', n: clouds }] : []),
    ];
    const to = targets.find((t) => t.to === pmsg.to) ?? targets[0];
    const others = openProjects.value.filter((x) => x.row.id !== project);
    const rule = p?.between ?? 'coordinators';
    const groups = st.joints.filter((j) => !project || j.members.some((m) => m.project === project));
    const RULES: Record<string, [string, string]> = {
        coordinators: ['Only coordinators reach across.', 'A message from another project goes to this one’s coordinator, marked with where it came from. It never wakes the workers.'],
        ask: ['You let each message through.', 'A message to or from another project waits on Home until you allow it. Then it goes to the coordinator.'],
        none: ['Nothing crosses.', `Whoever tries is told that ${name} takes no messages from other projects.`],
    };
    return (
        <div class="stack">
            {Header(
                name ? `${name} messages` : 'Messages',
                name ? `Between ${name}’s own sessions. Anything from outside is marked.` : 'What the sessions say to each other.',
                Seg('Show', [['all', 'All'], ['handoff', 'Handovers'], ...(others.length > 0 ? ([['outside', 'From other projects']] as ['outside', string][]) : [])], ui.msgFilter, (v) => (ui.msgFilter = v)),
                p ? { of: tileOf(project) } : undefined,
            )}
            <div class="split">
                <section class="card main-pane" aria-label="Messages">
                    <form class="msg-form" onSubmit={(e: Event) => { pmsg.to = to.to; sendToProject(e); }}>
                        <label class="field">
                            Message
                            <textarea rows={2} placeholder="What should they know?" model={() => pmsg.text} />
                        </label>
                        <div class="row-gap wrap msg-send">
                            <div class="pills" role="group" aria-label="Who gets it">
                                {targets.map((t) => (
                                    <button key={t.to} type="button" aria-pressed={t.to === to.to ? 'true' : 'false'} class={`pill-btn ${t.to === to.to ? 'on' : ''}`} style={t.to === to.to ? `border-color:${color}` : ''} onClick={() => (pmsg.to = t.to)}>
                                        {t.label}
                                    </button>
                                ))}
                            </div>
                            <button class="btn primary" type="submit" disabled={pmsg.busy || !pmsg.text.trim() || to.n === 0}>
                                Send to {to.to === 'coordinator' ? lead?.id ?? 'the coordinator' : n(to.n)}
                            </button>
                        </div>
                    </form>
                    {list.map(MessageRow)}
                    {list.length === 0 && (
                        <div class="empty-row">
                            {!said.loaded || said.project !== project ? 'Reading…' : mine.length > 0 ? `Nothing of that kind${name ? ` in ${name}` : ''}.` : `No messages${name ? ` in ${name}` : ''} yet.${others.length > 0 ? ' What other projects say to each other doesn’t show up here.' : ''}`}
                        </div>
                    )}
                </section>
                <div class="side-col">
                    {Card(
                        { title: name ? `Who hears what in ${name}` : 'Who hears what', id: 'msg-who' },
                        <div>
                            {[
                                ['crew send all', `The ${n(reach.length)}${name ? ` in ${name}` : ''}, nobody else.`],
                                [`crew send machine:${hosts[0] ?? '<machine>'}`, name ? `${name}’s sessions on that machine. Others working there don’t get it.` : 'The sessions on that machine.'],
                                ['crew send coordinator', lead || p?.coordinator ? `${name ? `${name}’s coordinator` : 'The coordinator'}, also after a handover.` : `Nobody yet: ${name || 'the crew'} has no coordinator.`],
                                ['crew watch', name ? `New tasks, handovers, GitHub events and reminders of ${name} only.` : 'New tasks, handovers, GitHub events and reminders.'],
                            ].map(([cmd, text]) => (
                                <div key={cmd} class="rule">
                                    <span class="mono xs">{cmd}</span>
                                    <span class="sm muted">{text}</span>
                                </div>
                            ))}
                        </div>,
                    )}
                    {p &&
                        others.length > 0 &&
                        Card(
                            { title: 'Other projects', id: 'msg-cross', right: To({ view: 'settings', class: 'more' }, 'Change') },
                            <div class="box">
                                <div class="cross">
                                    <span class="muted">{Icon('lock', 16)}</span>
                                    <span class="sm">
                                        <b>{RULES[rule][0]}</b> <span class="muted">{RULES[rule][1]}</span>
                                    </span>
                                </div>
                                {rule !== 'none' && <div class="code mono xs">crew send {others[0].row.id}:coordinator "…"</div>}
                            </div>,
                        )}
                    {groups.length > 0 &&
                        Card(
                            { title: 'Groups across projects', id: 'msg-joint' },
                            <div>
                                {groups.map((j) => (
                                    <div key={j.name} class="rule">
                                        <div class="row-gap wrap">
                                            <b class="grow">{j.name}</b>
                                            <button class="btn sm" type="button" onClick={() => endGroup(j.name)} aria-label={`End the group ${j.name}`}>
                                                End
                                            </button>
                                        </div>
                                        <span class="sm muted">
                                            {[...new Set(j.members.map((m) => m.project))].map((x) => `${projectOf(x)?.name ?? x}: ${j.members.filter((m) => m.project === x).map((m) => m.name).join(', ')}`).join('. ')}
                                        </span>
                                    </div>
                                ))}
                                <div class="card-note">These sessions may write to each other. Nothing else is shared.</div>
                            </div>,
                        )}
                </div>
            </div>
        </div>
    );
}
