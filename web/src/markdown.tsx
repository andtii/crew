// Markdown in session transcripts, rendered as nodes (never as HTML: the text comes from sessions
// and their tools, so nothing in it may become markup). Covers what agents write: paragraphs,
// headings, bullet and numbered lists, code blocks, tables, quotes, and inline **bold**, *em*,
// `code` and http(s) links.

type Node = unknown;

// Inline: `code` first (nothing inside it is formatted), then links, bold, em.
const INLINE = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+?)\*\*|__([^_]+?)__|(?<![\w*])\*([^*\s][^*]*?)\*(?![\w*])|(?<![\w_])_([^_\s][^_]*?)_(?![\w_])|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;

export function inline(text: string): Node[] {
    const out: Node[] = [];
    let last = 0;
    for (const m of text.matchAll(INLINE)) {
        const at = m.index ?? 0;
        if (at > last) out.push(text.slice(last, at));
        if (m[2] != null) out.push(<code>{m[2]}</code>);
        else if (m[3] != null) out.push(<a href={m[4]} target="_blank" rel="noreferrer">{inline(m[3])}</a>);
        else if (m[5] != null || m[6] != null) out.push(<strong>{inline(m[5] ?? m[6] ?? '')}</strong>);
        else if (m[7] != null || m[8] != null) out.push(<em>{inline(m[7] ?? m[8] ?? '')}</em>);
        else if (m[9] != null) out.push(<a href={m[9]} target="_blank" rel="noreferrer">{m[9]}</a>);
        last = at + m[0].length;
    }
    if (last < text.length) out.push(text.slice(last));
    return out;
}

const BULLET = /^(\s*)[-*+]\s+(.*)$/;
const NUMBER = /^(\s*)(\d+)[.)]\s+(.*)$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s*(```|~~~)/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function cells(row: string): string[] {
    let r = row.trim();
    if (r.startsWith('|')) r = r.slice(1);
    if (r.endsWith('|')) r = r.slice(0, -1);
    return r.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

// A list: consecutive items of one kind; deeper-indented items nest under the one before.
function list(lines: string[], start: number): { node: Node; next: number } {
    const first = BULLET.exec(lines[start]) ?? NUMBER.exec(lines[start]);
    const ordered = BULLET.exec(lines[start]) == null;
    const indent = (first?.[1] ?? '').length;
    const items: Node[][] = [];
    let i = start;
    while (i < lines.length) {
        const b = BULLET.exec(lines[i]);
        const n = NUMBER.exec(lines[i]);
        const m = ordered ? n : b;
        if (m != null && m[1].length === indent) {
            items.push([inline(ordered ? m[3] : m[2])]);
            i++;
            continue;
        }
        if ((b != null || n != null) && ((b ?? n)?.[1].length ?? 0) > indent && items.length > 0) {
            const sub = list(lines, i);
            items[items.length - 1].push(sub.node);
            i = sub.next;
            continue;
        }
        // A wrapped continuation of the last item.
        if (lines[i].trim() !== '' && /^\s{2,}\S/.test(lines[i]) && items.length > 0) {
            items[items.length - 1].push(' ', ...inline(lines[i].trim()));
            i++;
            continue;
        }
        break;
    }
    const lis = items.map((parts, k) => <li key={k}>{parts}</li>);
    const startAt = ordered ? Number((first as RegExpExecArray)[2]) : 1;
    return { node: ordered ? <ol start={startAt}>{lis}</ol> : <ul>{lis}</ul>, next: i };
}

// A long code block shows its first lines; the rest opens on request.
const FOLD_OVER = 12;
const PREVIEW = 6;

function CodeBlock(body: string[], lang: string): Node {
    if (body.length <= FOLD_OVER) return <pre><code>{body.join('\n')}</code></pre>;
    return (
        <details class="md-code">
            <summary>
                <pre class="md-preview"><code>{body.slice(0, PREVIEW).join('\n')}</code></pre>
                <span class="md-more"><span class="when-closed">Show all {body.length} lines{lang ? ` of ${lang}` : ''}</span><span class="when-open">Hide</span></span>
            </summary>
            <pre><code>{body.join('\n')}</code></pre>
        </details>
    );
}

export function Markdown(text: string): Node {
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const blocks: Node[] = [];
    let i = 0;
    let para: string[] = [];
    const flush = () => {
        if (para.length > 0) {
            const parts: Node[] = [];
            para.forEach((l, k) => {
                if (k > 0) parts.push(<br />);
                parts.push(...inline(l));
            });
            blocks.push(<p>{parts}</p>);
            para = [];
        }
    };
    while (i < lines.length) {
        const line = lines[i];
        if (FENCE.test(line)) {
            flush();
            const fence = (FENCE.exec(line) as RegExpExecArray)[1];
            const body: string[] = [];
            i++;
            while (i < lines.length && !lines[i].trim().startsWith(fence)) body.push(lines[i++]);
            i++;
            blocks.push(CodeBlock(body, line.trim().slice(fence.length).trim()));
            continue;
        }
        if (line.trim() === '') {
            flush();
            i++;
            continue;
        }
        const h = HEADING.exec(line);
        if (h != null) {
            flush();
            blocks.push(<div class={`md-h md-h${h[1].length}`}>{inline(h[2])}</div>);
            i++;
            continue;
        }
        if (RULE.test(line)) {
            flush();
            blocks.push(<hr />);
            i++;
            continue;
        }
        if (line.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1])) {
            flush();
            const head = cells(line);
            const rows: string[][] = [];
            i += 2;
            while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') rows.push(cells(lines[i++]));
            blocks.push(
                <div class="md-table">
                    <table>
                        <thead><tr>{head.map((c, k) => <th key={k}>{inline(c)}</th>)}</tr></thead>
                        <tbody>{rows.map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j}>{inline(c)}</td>)}</tr>)}</tbody>
                    </table>
                </div>,
            );
            continue;
        }
        if (BULLET.test(line) || NUMBER.test(line)) {
            flush();
            const l = list(lines, i);
            blocks.push(l.node);
            i = l.next;
            continue;
        }
        if (/^\s*>/.test(line)) {
            flush();
            const quoted: string[] = [];
            while (i < lines.length && /^\s*>/.test(lines[i])) quoted.push(lines[i++].replace(/^\s*>\s?/, ''));
            blocks.push(<blockquote>{Markdown(quoted.join('\n'))}</blockquote>);
            continue;
        }
        para.push(line);
        i++;
    }
    flush();
    return <div class="md">{blocks}</div>;
}
