/**
 * Which pointer gestures are a tap or a click on the map: one pointer that
 * barely moved. Anything else is the camera's. Pure, so it runs under node.
 */
export function createTap() {
    const downs = new Map();
    let spoiled = false;

    return {
        down(id, x, y, type, primary) {
            // A primary pointer starts a new gesture, whatever was left behind.
            if (primary) {
                downs.clear();
                spoiled = false;
            }
            // A finger drifts further than a mouse while pressing.
            downs.set(id, { x, y, slack: type === 'mouse' ? 6 : 12 });
            if (downs.size > 1) spoiled = true; // two fingers pan or pinch
        },

        /** True when this lift is a tap. */
        up(id, x, y) {
            const down = downs.get(id);
            downs.delete(id);

            return Boolean(down) && !spoiled && Math.abs(x - down.x) + Math.abs(y - down.y) < down.slack;
        },

        cancel(id) {
            downs.delete(id);
        },
    };
}
