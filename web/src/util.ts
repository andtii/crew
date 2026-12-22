import type { Agent, UsageWindow } from './api';

export function ago(ms: number, now: number): string {
    const s = Math.max(0, Math.floor((now - ms) / 1000));
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.floor(s / 60)}m`;
    if (s < 86400) return `${Math.floor(s / 3600)}h`;
    return `${Math.floor(s / 86400)}d`;
}

/** What a session is about: its title without the chain it continues ("continues s601: ") and the
 *  brief's own heading ("# Task: "). A title that is nothing else stays as it is. */
export function about(title: string): string {
    const t = title.replace(/^(continues [\w-]+: *)+/, '').replace(/^#+ +/, '').replace(/^Task: */, '').trim();
    return t || title;
}

// The exact time, for a title= tooltip next to an "ago".
export function when(ms: number): string {
    return ms > 0 ? new Date(ms).toLocaleString() : '';
}

export type Liveness = 'live' | 'lapsed' | 'quiet' | 'gone';

// 'lapsed': the session ran `crew watch` but it stopped (a running one long-polls every 25 s), so
// it is there but hears nothing until it starts the watch again. After a day it counts as gone.
export function liveness(a: Agent, now: number): Liveness {
    const s = (now - a.lastSeen) / 1000;
    const w = a.lastWatch ?? 0;
    if (w > 0 && now - w > 90000 && s < 86400) return 'lapsed';
    return s < 120 ? 'live' : s < 1800 ? 'quiet' : 'gone';
}

export const LIVENESS_TEXT: Record<Liveness, string> = { live: 'Live', lapsed: 'Watch stopped', quiet: 'Quiet', gone: 'Gone' };

// "#12", "router#12", "owner/router#12": the name right before the number, when there is one.
const REF = /((?:[\w.-]+\/)?[\w.-]+)?#(\d+)/g;

export function refsIn(...texts: (string | null | undefined)[]): { word: string; n: number }[] {
    return texts.flatMap((t) => [...(t ?? '').matchAll(REF)].map((m) => ({ word: m[1] ?? '', n: Number(m[2]) })));
}

export const OS_LABEL: Record<string, string> = { darwin: 'macOS', linux: 'Linux', win32: 'Windows' };

export const osLabel = (os: string) => OS_LABEL[os] ?? os;

// five_hour → 5h, seven_day → week, seven_day_opus → week opus, extra_usage → extra.
export function windowLabel(w: string): string {
    return w === 'five_hour' ? '5h' : w === 'extra_usage' ? 'extra' : w.startsWith('seven_day') ? `week${w.slice(9).replace(/_/g, ' ')}` : w.replace(/_/g, ' ');
}

export function usagePct(w: UsageWindow, now: number): number {
    const reset = w.resetsAt > 0 && w.resetsAt <= now;
    return reset ? 0 : Math.max(0, Math.round(w.utilization * 100));
}

export const gb = (b: number) => `${(b / 1073741824).toFixed(1)}G`;

export const heat = (pct: number) => (pct >= 90 ? 'hot' : pct >= 70 ? 'warm' : '');

// "sema, std: then, catch and finally (#924 step 2)" → areas [sema, std], text, ref "#924 step 2".
export function splitTitle(title: string): { areas: string[]; text: string; ref: string } {
    let text = title.trim();
    let areas: string[] = [];
    const m = /^([\w./-]+(?:, [\w./-]+)*): (.+)$/.exec(text);
    if (m && m[1].length <= 40) {
        areas = m[1].split(', ');
        text = m[2];
    }
    let ref = '';
    const r = /\s*\(([^()]*#\d+[^()]*)\)$/.exec(text);
    if (r) {
        ref = r[1];
        text = text.slice(0, r.index);
    }
    return { areas, text, ref };
}

// The hub's DUE line ("DUE re-review #1 (…), #2 (…); review #3 (…)  (crew prs --due …)") as counts.
export function dueSummary(text: string): string | null {
    const m = /DUE (.*?)(?:\s{2}\(crew prs|$)/.exec(text);
    if (!m) return null;
    const parts = m[1].split('; ').map((g) => {
        const name = g.split(' #')[0].trim();
        const n = (g.match(/#\d+/g) ?? []).length;
        return `${n} ${name}`;
    });
    const total = (m[1].match(/#\d+/g) ?? []).length;
    return `${total} pull request${total === 1 ? '' : 's'} due: ${parts.join(', ')}.`;
}

export function money(n: number): string {
    return `$${n.toFixed(2)}`;
}
