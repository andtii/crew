// Shows the hub's notifications, also when the dashboard isn't open (src/push.velt). A push has no
// text, so the browser maker's service never sees one: this asks the hub, with the device's own key
// that the page (src/push.ts) left in the cache. It caches nothing else and handles no requests.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

async function notes() {
    try {
        const key = await (await caches.open('crew-push')).match('/push/key');
        if (!key) return [];
        const res = await fetch('/push/notes', { method: 'POST', body: await key.text(), signal: AbortSignal.timeout(15000) });
        return res.ok ? await res.json() : [];
    } catch {
        return [];
    }
}

self.addEventListener('push', (e) => {
    e.waitUntil(
        (async () => {
            const got = await notes();
            // Something has to be shown at each push, or the browser takes the permission away.
            const show = got.length > 0 ? got : [{ title: 'crew', body: 'There is something new. Open the dashboard to see it.', tag: 'crew' }];
            await Promise.all(show.map((n) => self.registration.showNotification(n.title, { body: n.body, tag: n.tag, renotify: true, icon: '/icon-192.png' })));
        })(),
    );
});

self.addEventListener('notificationclick', (e) => {
    e.notification.close();
    e.waitUntil(
        (async () => {
            const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
            if (open.length > 0) return open[0].focus();
            return self.clients.openWindow('/');
        })(),
    );
});
