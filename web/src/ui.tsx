// Small pieces every view uses.

import { st, ui, ghByRef, ghUrl, type GhRef, now, go, hashFor, openProjects, type View } from './store';
import { heat, ago } from './util';
import type { Tile as TileInfo, Tone } from './derive';
import type { LinkRow } from './api';

const PATHS: Record<string, string> = {
    home: 'M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z',
    messages: 'M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-9l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
    memory: 'M6 3h9l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM9 11h6M9 15h6',
    settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M14 7a2 2 0 1 0 4 0 2 2 0 0 0-4 0zM6 17a2 2 0 1 0 4 0 2 2 0 0 0-4 0z',
    down: 'm6 9 6 6 6-6',
    lock: 'M7 11h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2zM8 11V8a4 4 0 0 1 8 0v3',
    secrets: 'M14.5 4a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM10.6 13.4 4 20v-3M7 17l2 2M16 8.5h.01',
    overview: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    sessions: 'M3 4h18v16H3zM7 9l3 3-3 3M13 15h4',
    tasks: 'M3 4h5v16H3zM10 4h5v11h-5zM17 4h4v7h-4z',
    prs: 'M6 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM6 15.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM18 15.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM6 8.5v7M18 15.5V10a3 3 0 0 0-3-3h-4M13 4.5 10.5 7 13 9.5',
    fleet: 'M3 4h18v7H3zM3 13h18v7H3zM7 7.5h.01M7 16.5h.01',
    plus: 'M12 5v14M5 12h14',
    bell: 'M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0',
    check: 'M20 6 9 17l-5-5',
    x: 'M6 6l12 12M18 6 6 18',
    chevron: 'm9 6 6 6-6 6',
    arrow: 'M5 12h14M13 6l6 6-6 6',
    refresh: 'M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5',
    menu: 'M4 6h16M4 12h16M4 18h16',
    link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
    external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
    pr: 'M6 3.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM6 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM18 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM6 8.5v7M18 15.5V9a3 3 0 0 0-3-3h-4M13 4l-2 2 2 2',
    issue: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
};

export const Icon = (name: keyof typeof PATHS | string, size = 18) => (
    <svg class="ic" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path d={PATHS[name] ?? ''} />
    </svg>
);

// A project's letter on its colour.
export const Tile = (t: TileInfo, size = 22) => (
    <span class="tile-mark" aria-hidden="true" style={`width:${size}px;height:${size}px;border-radius:${Math.max(5, Math.floor(size / 4))}px;background:${t.color};font-size:${Math.round(size * 0.55)}px`}>
        {t.letter}
    </span>
);

export const Chip = (tone: Tone, text: string, title = '') => (
    <span class={`chip c-${tone}`} title={title || undefined}>
        {text}
    </span>
);

/** A link to a page of the dashboard: opens in place, and in a tab of its own as any link does. */
export const To = (props: { view: View; arg?: string; project?: string; class?: string; title?: string; current?: boolean; label?: string; style?: string }, body: any) => (
    <a
        href={hashFor(props.view, props.arg ?? '', props.project ?? ui.project)}
        class={props.class}
        title={props.title}
        style={props.style}
        aria-label={props.label}
        aria-current={props.current ? 'page' : undefined}
        onClick={(e: MouseEvent) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey) return;
            e.preventDefault();
            go(props.view, props.arg ?? '', props.project ?? ui.project);
        }}
    >
        {body}
    </a>
);

const LINK_STATE: Record<string, [string, string]> = {
    'REVIEW DUE': ['review due', 'warn'],
    'RE-REVIEW DUE': ['re-review due', 'warn'],
    'WAITING AUTHOR': ['changes asked', 'bad'],
    'APPROVED, NOT LANDED': ['approved', 'ok'],
    'APPROVED, STALE': ['approved, pushed since', 'accent'],
    DRAFT: ['draft', 'off'],
    open: ['open', 'ok'],
    merged: ['merged', 'merged'],
    closed: ['closed', 'off'],
};

// A task's issue or pull request with its state: a link, or plain where it sits in a button.
export const LinkChip = (l: LinkRow, asLink = true) => {
    const [text, tone] = LINK_STATE[l.state] ?? [l.state.toLowerCase(), 'off'];
    const what = l.kind === 'pr' ? 'Pull request' : l.kind === 'issue' ? 'Issue' : 'On GitHub';
    const tip = `${what} ${l.ref}${l.title ? `: ${l.title}` : ''}${text ? ` (${text})` : ''}`;
    const inner = (
        <>
            {l.kind === 'pr' && Icon('pr', 12)}
            {l.kind === 'issue' && Icon('issue', 12)}
            <span>{l.ref}</span>
            {text && <span class="ref-state">{text}</span>}
        </>
    );
    return asLink ? (
        <a key={l.ref} class={`ref ref-gh link-${tone}`} href={l.url} target="_blank" rel="noreferrer" title={tip}>{inner}</a>
    ) : (
        <span key={l.ref} class={`ref ref-gh link-${tone}`} title={tip}>{inner}</span>
    );
};

// A "#n" with the latest GitHub line about it (PUSH, MERGED, QUEUE FAIL…).
export const Ref = (r: GhRef) => {
    const g = ghByRef.value.get(r.key);
    // "MERGED router#12: …": what happened, without the name.
    const label = g ? g.text.split('#')[0].replace(/[\w./-]*$/, '').trim() : '';
    const url = ghUrl(r);
    return (
        <a key={r.key} class={`ref ${g ? 'ref-gh' : ''}`} href={url || undefined} target="_blank" rel="noreferrer" title={g?.text ?? ''}>
            {r.label}
            {label && <span class="ref-state">{label}</span>}
        </a>
    );
};

export const Meter = (label: string, frac: number, title = '', text = '') => {
    const pct = Math.max(0, Math.min(100, Math.round(frac * 100)));
    return (
        <div class="meter" title={title}>
            <span class="meter-label">{label}</span>
            <span class="meter-bar">
                <span class={`meter-fill ${heat(pct)}`} style={`width:${pct}%`} />
            </span>
            <span class={`meter-pct ${heat(pct)}`}>{text || `${pct}%`}</span>
        </div>
    );
};

// Which project a new session or task is for: only while the page shows all of them.
export const ProjectField = (get: () => string) =>
    st.projects.length > 0 && !ui.project && (
        <label class="field">
            Project
            <select model={get} required>
                <option value="">Choose…</option>
                {openProjects.value.map((p) => (
                    <option key={p.row.id} value={p.row.id}>
                        {p.row.name}
                    </option>
                ))}
            </select>
        </label>
    );

// A section card: a titled box with an optional link or control on the right.
export const Card = (props: { title: string; count?: string | number; right?: any; id?: string; class?: string }, body: any) => (
    <section class={`card ${props.class ?? ''}`} aria-labelledby={props.id}>
        <div class="card-head">
            <h2 id={props.id}>
                {props.title} {props.count !== undefined && props.count !== '' && <span class="count">{props.count}</span>}
            </h2>
            {props.right}
        </div>
        {body}
    </section>
);

export const Link = (view: View, label: string, arg = '') => (
    <a
        href={hashFor(view, arg)}
        class="more"
        onClick={(e: Event) => {
            e.preventDefault();
            go(view, arg);
        }}
    >
        {label}
    </a>
);

export const Ago = (ms: number, suffix = '') => (
    <span class="dim nowrap" title={ms > 0 ? new Date(ms).toLocaleString() : ''}>
        {ago(ms, now.value)}
        {suffix}
    </span>
);

/** A page's title: the project's tile, what the page is, what it is for, its main button. */
export const Header = (title: string, sub: any, right?: any, tile?: { of: TileInfo; size?: number }) => (
    <header class="page-head">
        {tile && Tile(tile.of, tile.size ?? 36)}
        <div class="page-title">
            <h1>{title}</h1>
            {sub && <p>{sub}</p>}
        </div>
        {right}
    </header>
);

/** A row of choices of which one is taken. */
export const Seg = <T extends string>(label: string, options: [T, string][], value: T, pick: (v: T) => void, cls = '') => (
    <div class={`seg ${cls}`} role="group" aria-label={label}>
        {options.map(([v, text]) => (
            <button key={v} type="button" aria-pressed={value === v ? 'true' : 'false'} class={value === v ? 'on' : ''} onClick={() => pick(v)}>
                {text}
            </button>
        ))}
    </div>
);
