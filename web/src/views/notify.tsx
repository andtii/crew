// The Notifications panel ("Notify me") and signing in, which a Home Screen app needs: on an iPad it
// starts without what Safari knows.

import { signal } from 'sigx';
import { st, now } from '../store';
import { signInLink, signInWith } from '../api';
import { ago } from '../util';
import { Icon } from '../ui';
import { push, showPush, turnOn, testPush, removeDevice } from '../push';

const copied = signal({ note: '' });

async function copyLink() {
    try {
        await navigator.clipboard.writeText(signInLink());
        copied.note = 'Copied. Paste it when the crew app on the Home Screen asks you to sign in.';
    } catch {
        copied.note = "The browser didn't allow copying.";
    }
}

function why() {
    if (push.can === 'install')
        return (
            <>
                <p>An iPad or iPhone gives notifications only to an app on its Home Screen:</p>
                <ol class="notify-steps">
                    <li>
                        <button class="btn sm" onClick={copyLink}>Copy the sign-in link</button> It lets whoever has it into this dashboard, so paste it nowhere else.
                    </li>
                    <li>Tap the browser's Share button, then Add to Home Screen.</li>
                    <li>Open crew from the Home Screen, paste the link to sign in, and tap Notify me there.</li>
                </ol>
                {copied.note && <p class="muted" role="status">{copied.note}</p>}
            </>
        );
    if (push.can === 'insecure')
        return (
            <p>
                Browsers allow notifications only over https, and this page came over plain http.{' '}
                {st.publicUrl.startsWith('https://') ? <a href={signInLink(st.publicUrl)}>Open the dashboard's https address</a> : 'Give the hub an https address (crew hub --tunnel) and open that.'}
            </p>
        );
    if (push.can === 'blocked') return <p>Notifications from this page are blocked. Allow them in the browser's or the device's settings for this site, then come back here.</p>;
    return <p>This browser can't show notifications from a page.</p>;
}

export function NotifyPanel() {
    if (!push.open) return null;
    return (
        <section class="card pad notify" aria-label="Notifications">
            <div class="row-gap">
                <h2 class="grow">Notifications</h2>
                <button class="icon-btn sm" aria-label="Close" onClick={showPush}>{Icon('x', 14)}</button>
            </div>
            {push.can !== 'yes' && !push.on ? (
                why()
            ) : (
                <>
                    <p class="muted">
                        {push.on ? 'On for this device' : 'Get the alerts on this device'}, also when the dashboard isn't open: a question for you, a machine that is down, a limit that is reached.
                    </p>
                    <div class="row-gap wrap">
                        {push.on ? (
                            <>
                                <button class="btn sm" disabled={push.busy} onClick={testPush}>Send a test</button>
                                <button class="btn sm" disabled={push.busy} onClick={() => removeDevice(push.id)}>Turn off</button>
                            </>
                        ) : (
                            <button class="btn primary" disabled={push.busy} onClick={turnOn}>{push.busy ? 'Turning on…' : 'Turn on'}</button>
                        )}
                    </div>
                </>
            )}
            {push.note && <p role="status">{push.note}</p>}
            {push.error && <p class="bad" role="alert">{push.error}</p>}
            {push.devices.some((d) => d.id !== push.id) && (
                <div>
                    <div class="dim xs">Other devices</div>
                    {push.devices
                        .filter((d) => d.id !== push.id)
                        .map((d) => (
                            <div class="row-gap notify-dev" key={d.id}>
                                <span class="grow">
                                    {d.label} <span class="dim xs">added {ago(d.at, now.value)} ago{d.failed ? `; the last one failed: ${d.failed}` : ''}</span>
                                </span>
                                <button class="btn sm" disabled={push.busy} aria-label={`Turn off for ${d.label}`} onClick={() => removeDevice(d.id)}>Turn off</button>
                            </div>
                        ))}
                </div>
            )}
        </section>
    );
}

const si = signal({ text: '' });

export function SignIn() {
    return (
        <form
            class="card pad form notify"
            onSubmit={(e: Event) => {
                e.preventDefault();
                if (signInWith(si.text)) location.reload();
            }}
        >
            <h2>Sign in to crew</h2>
            <p class="muted">Paste the dashboard's sign-in link, or the hub's token (CREW_TOKEN). On an iPad or iPhone: copy the link in the browser, under Notify me.</p>
            <label class="field">
                Link or token
                <input type="password" name="token" autoComplete="current-password" model={() => si.text} />
            </label>
            <button class="btn primary" type="submit" disabled={!si.text.trim()}>Sign in</button>
        </form>
    );
}
