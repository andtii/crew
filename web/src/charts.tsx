// Small hand-drawn charts for the dashboard (no library): a line chart over time with a crosshair
// tooltip, a column chart with a tooltip per bar, and the table view each carries. Colors are the
// --series-N tokens (validated for both themes); text always wears the text tokens.

import { signal } from 'sigx';

export type Series = { name: string; slot: number; values: number[] }; // a value < 0: no data there

// The one chart being hovered, and where.
const hover = signal({ id: '', i: -1 });

// Each chart draws at its box's real width (text stays 11px however wide the card is): measured
// after a render, and again when the window changes size.
const sizes = signal({ w: {} as Record<string, number> });
let measuring = false;
function measure() {
    if (measuring) return;
    measuring = true;
    requestAnimationFrame(() => {
        measuring = false;
        const next: Record<string, number> = { ...sizes.w };
        let changed = false;
        document.querySelectorAll<HTMLElement>('.chart-plot[data-chart]').forEach((el) => {
            const id = el.dataset.chart ?? '';
            const w = Math.round(el.clientWidth);
            if (w > 0 && Math.abs((next[id] ?? 0) - w) > 1) {
                next[id] = w;
                changed = true;
            }
        });
        if (changed) sizes.w = next;
    });
}
if (typeof window !== 'undefined') window.addEventListener('resize', measure);
const widthOf = (id: string) => {
    measure();
    return sizes.w[id] ?? 640;
};
const PAD = { l: 40, r: 92, t: 12, b: 26 };

function clockOf(ms: number): string {
    const d = new Date(ms);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function pathOf(values: number[], x: (i: number) => number, y: (v: number) => number): string {
    let d = '';
    let pen = false;
    values.forEach((v, i) => {
        if (v < 0) {
            pen = false;
            return;
        }
        d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
        pen = true;
    });
    return d;
}

function lastOf(values: number[]): number {
    for (let i = values.length - 1; i >= 0; i--) if (values[i] >= 0) return i;
    return -1;
}

function indexAt(e: PointerEvent, n: number, W: number): number {
    const r = (e.currentTarget as Element).getBoundingClientRect();
    const plotL = (PAD.l / W) * r.width;
    const plotW = ((W - PAD.l - PAD.r) / W) * r.width;
    const f = (e.clientX - r.left - plotL) / plotW;
    return Math.max(0, Math.min(n - 1, Math.round(f * (n - 1))));
}

// Lines over time: `times` (ms) along x, every series on one y scale from 0 to yMax.
export function LineChart(p: { id: string; title: string; times: number[]; series: Series[]; yMax: number; ticks: number[]; fmt: (v: number) => string; height?: number; area?: boolean }) {
    const H = p.height ?? 200;
    const W = widthOf(p.id);
    const n = p.times.length;
    const x = (i: number) => PAD.l + (n <= 1 ? 0 : (i / (n - 1)) * (W - PAD.l - PAD.r));
    const y = (v: number) => PAD.t + (1 - Math.min(v, p.yMax) / p.yMax) * (H - PAD.t - PAD.b);
    const on = hover.id === p.id && hover.i >= 0 && hover.i < n ? hover.i : -1;
    // End labels only where they don't collide (the legend and tooltip carry the rest).
    const ends = p.series.map((s) => ({ s, i: lastOf(s.values) })).filter((e) => e.i >= 0).sort((a, b) => y(a.s.values[a.i]) - y(b.s.values[b.i]));
    const shown = ends.filter((e, k) => k === 0 || Math.abs(y(e.s.values[e.i]) - y(ends[k - 1].s.values[ends[k - 1].i])) >= 13);
    const xTicks = n > 1 ? [0, Math.floor((n - 1) / 3), Math.floor((2 * (n - 1)) / 3), n - 1] : [];
    return (
        <figure class="chart" aria-label={p.title}>
            {p.series.length > 1 && (
                <div class="chart-legend">
                    {p.series.map((s) => (
                        <span key={s.name}>
                            <span class={`key-line s${s.slot}`} />
                            {s.name}
                        </span>
                    ))}
                </div>
            )}
            <div class="chart-plot" data-chart={p.id}>
                <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={p.title}
                    onPointerMove={(e: PointerEvent) => { hover.id = p.id; hover.i = indexAt(e, n, W); }}
                    onPointerLeave={() => { if (hover.id === p.id) hover.i = -1; }}>
                    {p.ticks.map((t) => (
                        <g key={t}>
                            <line class="grid" x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} />
                            <text class="tick" x={PAD.l - 8} y={y(t) + 4} text-anchor="end">{p.fmt(t)}</text>
                        </g>
                    ))}
                    {xTicks.map((i) => (
                        <text key={i} class="tick" x={x(i)} y={H - 6} text-anchor={i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}>{clockOf(p.times[i])}</text>
                    ))}
                    {p.area && p.series.length === 1 && n > 1 && (
                        <path class={`area s${p.series[0].slot}`} d={`${pathOf(p.series[0].values, x, y)}L${x(lastOf(p.series[0].values))},${y(0)}L${x(p.series[0].values.findIndex((v) => v >= 0))},${y(0)}Z`} />
                    )}
                    {p.series.map((s) => <path key={s.name} class={`line s${s.slot}`} d={pathOf(s.values, x, y)} />)}
                    {shown.map((e) => (
                        <g key={e.s.name}>
                            <circle class={`dot s${e.s.slot}`} cx={x(e.i)} cy={y(e.s.values[e.i])} r={4} />
                            <text class="end-label" x={x(e.i) + 9} y={y(e.s.values[e.i]) + 4}>{p.series.length > 1 ? `${e.s.name} ` : ''}{p.fmt(e.s.values[e.i])}</text>
                        </g>
                    ))}
                    {on >= 0 && (
                        <g>
                            <line class="crosshair" x1={x(on)} x2={x(on)} y1={PAD.t} y2={H - PAD.b} />
                            {p.series.map((s) => s.values[on] >= 0 && <circle key={s.name} class={`dot s${s.slot}`} cx={x(on)} cy={y(s.values[on])} r={4} />)}
                        </g>
                    )}
                </svg>
                {on >= 0 && (
                    <div class="chart-tip" style={`left:${(x(on) / W) * 100}%`} role="status">
                        <div class="tip-head">{clockOf(p.times[on])}</div>
                        {p.series.map((s) => (
                            <div key={s.name} class="tip-row">
                                <span class={`key-line s${s.slot}`} />
                                <strong>{s.values[on] >= 0 ? p.fmt(s.values[on]) : '–'}</strong>
                                <span class="dim">{s.name}</span>
                            </div>
                        ))}
                    </div>
                )}
            </div>
            <details class="chart-table">
                <summary>Table</summary>
                <div class="table-scroll">
                    <table>
                        <thead>
                            <tr>
                                <th>Time</th>
                                {p.series.map((s) => <th key={s.name}>{s.name}</th>)}
                            </tr>
                        </thead>
                        <tbody>
                            {p.times.map((t, i) => (
                                <tr key={t}>
                                    <td>{clockOf(t)}</td>
                                    {p.series.map((s) => <td key={s.name}>{s.values[i] >= 0 ? p.fmt(s.values[i]) : '–'}</td>)}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </details>
        </figure>
    );
}

// Columns: one series, or a few side by side (`series`), with `labels` along x. With one series the
// last bar (today) and the highest carry their value; with several, the legend and tooltip do.
export function ColumnChart(p: { id: string; title: string; labels: string[]; values?: number[]; series?: Series[]; fmt: (v: number) => string; tickFmt?: (v: number) => string; tip?: (i: number) => string; height?: number }) {
    const H = p.height ?? 200;
    const W = widthOf(p.id);
    const series: Series[] = p.series ?? [{ name: p.title, slot: 1, values: p.values ?? [] }];
    const k = series.length;
    const n = p.labels.length;
    const max = Math.max(0, ...series.flatMap((s) => s.values));
    const top = niceMax(max);
    const l = 48;
    const r = 8;
    const band = (W - l - r) / Math.max(1, n);
    const bw = Math.max(3, Math.min(24, (band * 0.66 - (k - 1) * 2) / k));
    const y = (v: number) => PAD.t + 14 + (1 - v / top) * (H - PAD.t - 14 - PAD.b);
    const ticks = [0, top / 2, top];
    const on = hover.id === p.id && hover.i >= 0 && hover.i < n ? hover.i : -1;
    const best = k === 1 ? series[0].values.indexOf(max) : -1;
    // As many x labels as fit (about 48px each), counted back from the last bar (today).
    const stride = Math.max(1, Math.ceil(48 / band));
    const labelAt = (i: number) => (n - 1 - i) % stride === 0;
    const group = k * bw + (k - 1) * 2;
    return (
        <figure class="chart" aria-label={p.title}>
            {k > 1 && (
                <div class="chart-legend">
                    {series.map((s) => (
                        <span key={s.name}>
                            <span class={`key-box s${s.slot}`} />
                            {s.name}
                        </span>
                    ))}
                </div>
            )}
            <div class="chart-plot" data-chart={p.id}>
                <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={p.title} onPointerLeave={() => { if (hover.id === p.id) hover.i = -1; }}>
                    {ticks.map((t) => (
                        <g key={t}>
                            <line class="grid" x1={l} x2={W - r} y1={y(t)} y2={y(t)} />
                            <text class="tick" x={l - 8} y={y(t) + 4} text-anchor="end">{(p.tickFmt ?? p.fmt)(t)}</text>
                        </g>
                    ))}
                    {p.labels.map((lab, i) => {
                        const cx = l + band * i + band / 2;
                        return (
                            <g key={i} onPointerEnter={() => { hover.id = p.id; hover.i = i; }} tabIndex={0} onFocus={() => { hover.id = p.id; hover.i = i; }}>
                                <rect class="hit" x={l + band * i} y={PAD.t} width={band} height={y(0) - PAD.t} />
                                {series.map((s, j) => {
                                    const v = s.values[i] ?? 0;
                                    const h = Math.max(0, y(0) - y(v));
                                    const rad = Math.min(4, h, bw / 2);
                                    const x0 = cx - group / 2 + j * (bw + 2);
                                    // A 4px rounded data end, square at the baseline; 2px of surface between neighbors.
                                    const d = h <= 0 ? '' : `M${x0},${y(0)}V${y(v) + rad}Q${x0},${y(v)} ${x0 + rad},${y(v)}H${x0 + bw - rad}Q${x0 + bw},${y(v)} ${x0 + bw},${y(v) + rad}V${y(0)}Z`;
                                    return d && <path key={s.name} class={`bar s${s.slot}${on === i ? ' on' : ''}`} d={d} />;
                                })}
                                {k === 1 && (i === n - 1 || i === best) && (series[0].values[i] ?? 0) > 0 && (
                                    <text class="bar-label" x={cx} y={y(series[0].values[i]) - 6} text-anchor="middle">{p.fmt(series[0].values[i])}</text>
                                )}
                                {labelAt(i) && <text class="tick" x={cx} y={H - 6} text-anchor="middle">{lab}</text>}
                            </g>
                        );
                    })}
                    <line class="axis" x1={l} x2={W - r} y1={y(0)} y2={y(0)} />
                </svg>
                {on >= 0 && (
                    <div class="chart-tip" style={`left:${((l + band * on + band / 2) / W) * 100}%`} role="status">
                        <div class="tip-head">{p.labels[on]}</div>
                        {series.map((s) => (
                            <div key={s.name} class="tip-row">
                                {k > 1 && <span class={`key-box s${s.slot}`} />}
                                <strong>{p.fmt(s.values[on] ?? 0)}</strong>
                                {k > 1 && <span class="dim">{s.name}</span>}
                            </div>
                        ))}
                        {p.tip && <div class="dim xs">{p.tip(on)}</div>}
                    </div>
                )}
            </div>
            <details class="chart-table">
                <summary>Table</summary>
                <div class="table-scroll">
                    <table>
                        {k > 1 && (
                            <thead>
                                <tr>
                                    <th />
                                    {series.map((s) => <th key={s.name}>{s.name}</th>)}
                                </tr>
                            </thead>
                        )}
                        <tbody>
                            {p.labels.map((lab, i) => (
                                <tr key={lab}>
                                    <td>{lab}</td>
                                    {series.map((s) => <td key={s.name}>{p.fmt(s.values[i] ?? 0)}</td>)}
                                    {p.tip && <td class="dim">{p.tip(i)}</td>}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </details>
        </figure>
    );
}

// A clean axis top: 1, 2 or 5 times a power of ten, at least `v`.
export function niceMax(v: number): number {
    if (v <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 2, 5, 10]) if (m * p >= v) return m * p;
    return 10 * p;
}
