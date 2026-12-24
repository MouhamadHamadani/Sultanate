/**
 * Periodic autosave. Synchronous POST, no queue, no websocket — the client sim
 * is the source of truth and this just pushes whatever it has reached.
 *
 * Saves are versioned. Each response carries the town's new save_version and
 * the next request echoes it back; if another tab has saved in between, the
 * server answers 409 and this stops rather than overwriting that session.
 *
 * A reload would look like that second tab. The browser renders the new page
 * before the old one's `pagehide` runs, so the new page is a version behind its
 * own closing save, and missing the play in it. So the old page also leaves that
 * request in sessionStorage, and the new one calls resumeSave() before the sim
 * starts.
 */

import { t } from './i18n.js';

const unloadKey = (url) => `sultanate:unload:${url}`;

function post(url, body, keepalive = false) {
    return fetch(url, {
        method: 'POST',
        keepalive,
        headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'X-CSRF-TOKEN': document.querySelector('meta[name="csrf-token"]').content,
        },
        body,
    });
}

/**
 * True means this page is older than the town the server now holds: reload.
 *
 * Sends the previous page's closing save again, unchanged. Whichever of the two
 * arrives first is stored and the other gets a 409, so once this one is answered
 * the server has that play however slow the original was. It also lands a save
 * the browser refused to send with `keepalive` (bodies over 64 KiB). The version
 * check is the same as for the original, so it cannot overwrite another session.
 */
export async function resumeSave({ url, version }) {
    let body;
    try {
        body = sessionStorage.getItem(unloadKey(url));
        sessionStorage.removeItem(unloadKey(url)); // one try, so no reload loop
    } catch {
        return false; // storage disabled
    }

    // A page rendered after the save landed boots with a later version.
    if (!body || JSON.parse(body).save_version !== version) return false;

    try {
        const res = await post(url, body);
        return res.ok || res.status === 409 || res.status === 423;
    } catch {
        return false;
    }
}

export function createSaver({ url, payload, version, intervalMs = 15000, onStatus = () => {}, onConflict = () => {} }) {
    let saveVersion = version;
    let dirty = false;
    let inFlight = false;
    let stopped = false;

    const body = () => JSON.stringify({ ...payload(), save_version: saveVersion });

    async function flush({ keepalive = false } = {}) {
        if (stopped || !dirty || inFlight) return;

        inFlight = true;
        dirty = false;

        try {
            const res = await post(url, body(), keepalive);

            if (res.status === 409) {
                // Another session owns this town now. Retrying would either
                // fail forever or, worse, eventually win and destroy its work.
                stop();
                onConflict(await res.json());
                return;
            }

            if (res.status >= 400 && res.status < 500) {
                // A rejected payload will be rejected identically next time —
                // retrying just hides it. Surface it and stand down.
                stop();
                onStatus({ ok: false, error: t('rejected (:status)', { status: res.status }), fatal: true });
                return;
            }

            if (!res.ok) throw new Error(`HTTP ${res.status}`);

            const reply = await res.json();
            saveVersion = reply.save_version ?? saveVersion;
            onStatus({ ok: true, at: reply.saved_at, reply });
        } catch (e) {
            // Network or server error: put the flag back so the next interval
            // retries instead of silently dropping the turn's progress.
            dirty = true;
            onStatus({ ok: false, error: e.message });
        } finally {
            inFlight = false;
        }
    }

    const timer = setInterval(flush, intervalMs);

    function stop() {
        stopped = true;
        clearInterval(timer);
    }

    // pagehide fires on tab close and bfcache navigation; keepalive lets the
    // request outlive the document. sendBeacon cannot carry the CSRF header.
    addEventListener('pagehide', () => {
        // An autosave still in flight counts: unloading may abort it.
        if (stopped || (!dirty && !inFlight)) return;
        try {
            sessionStorage.setItem(unloadKey(url), body());
        } catch {
            // Storage disabled or full: the keepalive below is still tried.
        }
        flush({ keepalive: true });
    });

    return {
        touch: () => { dirty = true; },
        flush,
        stop,
    };
}
