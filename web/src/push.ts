// "Notify me": this device's notifications (Web Push). The hub's side is src/push.velt; what shows
// them is public/sw.js.

import { signal } from 'sigx';
import { rpc } from './api';

export type Device = { id: string; label: string; at: number; sentAt: number; failed: string };

/** What this browser can do. `install`: only as a Home Screen app (iPad and iPhone). */
export type Can = 'yes' | 'install' | 'insecure' | 'blocked' | 'no';

export const push = signal({
    open: false, // the panel
    on: false,
    can: 'yes' as Can,
    busy: false,
    note: '',
    error: '',
    id: '', // this device, as the hub knows it
    devices: [] as Device[],
});

const ID = 'crew.push';
const CACHE = 'crew-push';

// An iPad says it is a Mac; a Mac has no touch screen.
const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

function can(): Can {
    if (!window.isSecureContext) return 'insecure';
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || typeof Notification === 'undefined') return isIos() && !standalone() ? 'install' : 'no';
    return Notification.permission === 'denied' ? 'blocked' : 'yes';
}

function label(): string {
    const ua = navigator.userAgent;
    const what = isIos() ? (/iPhone/.test(ua) ? 'iPhone' : 'iPad') : /Android/.test(ua) ? 'Android' : /Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Device';
    const by = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
    return by && !standalone() ? `${what}, ${by}` : what;
}

function saved(): string {
    try {
        return localStorage.getItem(ID) ?? '';
    } catch {
        return '';
    }
}

function bytes(key: string): Uint8Array<ArrayBuffer> {
    const b = atob(key.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

async function subscribe() {
    await navigator.serviceWorker.register('/sw.js');
    const reg = await navigator.serviceWorker.ready;
    const { key } = await rpc<{ key: string }>('push-key');
    // One made with another key (a hub set up anew) can't be used, and blocks a new one.
    await (await reg.pushManager.getSubscription())?.unsubscribe();
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
    const d = await rpc<{ id: string; key: string }>('push-add', { url: sub.endpoint, title: label() });
    await (await caches.open(CACHE)).put('/push/key', new Response(d.key));
    localStorage.setItem(ID, d.id);
    push.id = d.id;
    push.on = true;
}

async function list() {
    push.devices = await rpc<Device[]>('push-list');
}

/** At the start: is it on, and does the hub still know this device? */
export async function startPush() {
    push.can = can();
    if (push.can !== 'yes' || Notification.permission !== 'granted') return;
    // Earlier versions showed them from the page itself, while it was open.
    let before = false;
    try {
        before = localStorage.getItem('crew.notify') === '1';
        localStorage.removeItem('crew.notify');
    } catch {
        // no storage
    }
    const id = saved();
    if (!id && !before) return;
    try {
        await list();
        const reg = await navigator.serviceWorker.getRegistration('/');
        const sub = await reg?.pushManager.getSubscription();
        if (sub && push.devices.some((d) => d.id === id)) {
            push.id = id;
            push.on = true;
            void reg?.update().catch(() => {});
        } else {
            await subscribe();
        }
    } catch (e) {
        push.error = (e as Error).message;
    }
}

async function during(what: () => Promise<void>) {
    push.busy = true;
    push.error = '';
    push.note = '';
    try {
        await what();
    } catch (e) {
        push.error = (e as Error).message;
    } finally {
        push.busy = false;
    }
}

export function showPush() {
    push.open = !push.open;
    push.note = '';
    push.error = '';
    if (!push.open) return;
    push.can = can();
    window.scrollTo(0, 0);
    void list().catch((e) => (push.error = (e as Error).message));
}

export const turnOn = () =>
    during(async () => {
        // First, while the click still counts: Safari asks for nothing later than that.
        const p = await Notification.requestPermission();
        push.can = can();
        if (p !== 'granted') {
            if (p === 'default') push.note = 'Not allowed yet: tap Turn on again, and allow it when the browser asks.';
            return;
        }
        await subscribe();
        await list();
        await rpc('push-test', { session: push.id });
        push.note = 'On. A test notification is on its way.';
    });

export const testPush = () =>
    during(async () => {
        await rpc('push-test', { session: push.id });
        push.note = 'A test notification is on its way.';
    });

/** Turns them off for a device: this one, or one that is lost. */
export const removeDevice = (id: string) =>
    during(async () => {
        await rpc('push-remove', { session: id });
        if (id === push.id) {
            const reg = await navigator.serviceWorker.getRegistration('/');
            await (await reg?.pushManager.getSubscription())?.unsubscribe();
            await caches.delete(CACHE);
            localStorage.removeItem(ID);
            push.id = '';
            push.on = false;
        }
        await list();
    });
