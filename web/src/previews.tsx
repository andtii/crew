// Dev servers on the machines, opened from anywhere (src/preview.velt): on a session's page and
// on each machine's card.

import { type Preview } from './api';
import { st, now, act, refresh, openPreview, pv } from './store';
import { ago } from './util';
import { Icon } from './ui';

export const previewOver = (p: Preview) => p.status === 'closed' || p.status === 'failed';
/** The link that lets this browser in; the preview drops the key from the address at once. */
const linkOf = (p: Preview) => `${p.url}/?crew_key=${p.key}`;

const TONE: Record<Preview['status'], string> = { starting: 'st-starting', open: 'st-working', closed: 'st-exited', failed: 'st-failed' };

export function PreviewRow(p: Preview) {
    return (
        <div key={p.id} class="mini-row preview-row">
            <span class="mono">:{p.port}</span>
            <span class={`chip ${TONE[p.status]}`}>{p.status}</span>
            <span class="grow dim sm preview-note" title={p.note || p.url}>
                {p.status === 'starting' ? 'Getting an address, a few seconds' : p.status === 'open' ? `closes in ${ago(now.value, p.until)}` : p.note}
            </span>
            {p.status === 'open' && (
                <a class="btn sm primary" href={linkOf(p)} target="_blank" rel="noreferrer">
                    Open {Icon('external', 14)}
                </a>
            )}
            {!previewOver(p) && (
                <button class="btn sm ghost" aria-label={`Close the preview of port ${p.port}`} onClick={() => act('preview-close', { preview: p.id }).then(refresh)}>
                    Close
                </button>
            )}
        </div>
    );
}

/** `at`: the session (or "" for the machine alone); `guesses`: ports its chat mentions. */
export function PreviewForm(runner: string, session: string, guesses: number[] = []) {
    const r = st.runners.find((x) => x.name === runner);
    if (!r) return <div class="dim sm">Its machine runs no crew runner, so nothing there can open a preview.</div>;
    if (!r.previews) return <div class="dim sm">{runner} runs a crew from before previews: update it under Fleet, Updates.</div>;
    const at = session || runner;
    const taken = st.previews.filter((p) => p.runner === runner && !previewOver(p)).map((p) => p.port);
    const free = guesses.filter((g) => !taken.includes(g));
    return (
        <div class="preview-form">
            {free.length > 0 && (
                <div class="row-gap wrap">
                    <span class="dim sm">Seen in the chat:</span>
                    {free.map((g) => (
                        <button key={g} class="btn sm" disabled={pv.busy} onClick={() => openPreview(runner, session, g)}>
                            Open :{g}
                        </button>
                    ))}
                </div>
            )}
            <form
                class="row-gap"
                onSubmit={(e: Event) => {
                    e.preventDefault();
                    const n = Number(pv.at === at ? pv.port : '');
                    if (Number.isInteger(n) && n > 0 && n < 65536) openPreview(runner, session, n);
                }}
            >
                <label class="sr-only" for={`port-${at}`}>Port on {runner}</label>
                <input
                    id={`port-${at}`}
                    class="preview-port"
                    inputMode="numeric"
                    placeholder="Port, e.g. 5173"
                    value={pv.at === at ? pv.port : ''}
                    onInput={(e: Event) => pv.$set({ at, port: (e.target as HTMLInputElement).value.trim(), busy: pv.busy })}
                />
                <button class="btn sm" type="submit" disabled={pv.busy}>Preview</button>
            </form>
        </div>
    );
}

/** The ports of local addresses in these texts, the latest first. */
export function portsIn(texts: string[]): number[] {
    const out: number[] = [];
    for (const t of texts) {
        for (const m of t.matchAll(/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d{2,5})\b/g)) {
            const n = Number(m[1]);
            if (n > 0 && n < 65536 && n !== 4747) out.unshift(n);
        }
    }
    return [...new Set(out)].slice(0, 4);
}
