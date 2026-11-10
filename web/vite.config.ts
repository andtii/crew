import { defineConfig } from 'vite';
import { sigxPlugin } from '@sigx/vite';

// `npm run dev` proxies the hub (CREW_HUB, default localhost:4747) so the page talks to it as in production.
const hub = process.env.CREW_HUB ?? 'http://127.0.0.1:4747';

export default defineConfig({
    plugins: [sigxPlugin()],
    oxc: { jsx: { runtime: 'automatic', importSource: 'sigx' } },
    server: { proxy: { '/rpc': hub.includes('://') ? hub : `http://${hub}` } },
});
