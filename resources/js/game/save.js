/**
 * Periodic autosave. Synchronous POST, no queue, no websocket — the client sim
 * is the source of truth and this just pushes whatever it has reached.
 *
 * Saves are versioned. Each response carries the town's new save_version and
 * the next request echoes it back; if another tab has saved in between, the
 * server answers 409 and this stops rather than overwriting that session.
 */

export function createSaver({ url, payload, version, intervalMs = 15000, onStatus = () => {}, onConflict = () => {} }) {
    const csrf = document.querySelector('meta[name="csrf-token"]').content;

    let saveVersion = version;
    let dirty = false;
    let inFlight = false;
    let stopped = false;

    async function flush({ keepalive = false } = {}) {
        if (stopped || !dirty || inFlight) return;

        inFlight = true;
        dirty = false;

        try {
            const res = await fetch(url, {
                method: 'POST',
                keepalive,
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json',
                    'X-CSRF-TOKEN': csrf,
                },
                body: JSON.stringify({ ...payload(), save_version: saveVersion }),
            });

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
                onStatus({ ok: false, error: `rejected (${res.status})`, fatal: true });
                return;
            }

            if (!res.ok) throw new Error(`HTTP ${res.status}`);

            const body = await res.json();
            saveVersion = body.save_version ?? saveVersion;
            onStatus({ ok: true, at: body.saved_at });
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
    addEventListener('pagehide', () => flush({ keepalive: true }));

    return {
        touch: () => { dirty = true; },
        flush,
        stop,
    };
}
