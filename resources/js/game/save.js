/**
 * Periodic autosave. Synchronous POST, no queue, no websocket — the client sim
 * is the source of truth and this just pushes whatever it has reached.
 */

export function createSaver({ url, payload, intervalMs = 15000, onStatus = () => {} }) {
    const csrf = document.querySelector('meta[name="csrf-token"]').content;

    let dirty = false;
    let inFlight = false;

    async function flush({ keepalive = false } = {}) {
        if (!dirty || inFlight) return;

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
                body: JSON.stringify(payload()),
            });

            if (!res.ok) throw new Error(`HTTP ${res.status}`);

            const { saved_at: at } = await res.json();
            onStatus({ ok: true, at });
        } catch (e) {
            // Put the flag back so the next interval retries instead of
            // silently dropping the turn's progress.
            dirty = true;
            onStatus({ ok: false, error: e.message });
        } finally {
            inFlight = false;
        }
    }

    const timer = setInterval(flush, intervalMs);

    // pagehide fires on tab close and bfcache navigation; keepalive lets the
    // request outlive the document. sendBeacon cannot carry the CSRF header.
    addEventListener('pagehide', () => flush({ keepalive: true }));

    return {
        touch: () => { dirty = true; },
        flush,
        stop: () => clearInterval(timer),
    };
}
