// The hub's types (src/store.velt) and its one endpoint, POST /rpc.

export type Agent = {
    name: string;
    host: string;
    os: string;
    tags: string[];
    dir: string;
    status: string;
    lastSeen: number;
};

export type Note = { at: number; by: string; text: string };

export type Task = {
    id: number;
    title: string;
    body: string;
    from: string;
    to: string | null;
    os: string | null;
    tags: string[];
    status: 'open' | 'claimed' | 'done' | 'failed' | 'cancelled';
    claimedBy: string | null;
    result: string | null;
    notes: Note[];
    created: number;
    updated: number;
};

export type CrewEvent = {
    seq: number;
    at: number;
    kind: string;
    from: string;
    to: string | null;
    task: number;
    text: string;
};

export type Snapshot = {
    agents: Agent[];
    tasks: Task[];
    events: CrewEvent[];
    last: number;
    repo: string;
    now: number;
};

export const OPERATOR = 'operator';

const TOKEN_KEY = 'crew.token';

function token(): string {
    const fromUrl = new URLSearchParams(location.search).get('token');
    try {
        if (fromUrl) localStorage.setItem(TOKEN_KEY, fromUrl);
        return fromUrl ?? localStorage.getItem(TOKEN_KEY) ?? '';
    } catch {
        return fromUrl ?? '';
    }
}

export class RpcError extends Error {
    constructor(public status: number, message: string) {
        super(message);
    }
}

export async function rpc<T>(op: string, args: Record<string, unknown> = {}): Promise<T> {
    const res = await fetch('/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-crew-token': token() },
        body: JSON.stringify({ op, as: OPERATOR, ...args }),
    });
    const text = await res.text();
    if (!res.ok) {
        let msg = text;
        try {
            msg = JSON.parse(text).error ?? text;
        } catch {
            // not JSON
        }
        throw new RpcError(res.status, msg);
    }
    return JSON.parse(text) as T;
}
