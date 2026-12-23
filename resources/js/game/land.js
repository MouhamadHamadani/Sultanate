/**
 * The one block of land waiting for the server.
 *
 * The server takes the price itself, so a click only reserves it: the price
 * leaves the treasury at once, and every save posts the figure from before it
 * and names the block, until a save reply says what became of it. The grid gets
 * the block only when the server has granted it.
 */
export function createPurchase() {
    let pending = null; // { id, price }

    return {
        waiting: () => pending !== null,
        /** Set the price aside. False, changing nothing, while one waits or if short. */
        reserve(town, id, price) {
            if (pending || town.treasury < price) return false;

            town.treasury -= price;
            pending = { id, price };
            return true;
        },
        /** What a save posts over the town's own figures while one waits. */
        fields: (town) => (pending ? { treasury: town.treasury + pending.price, buy: [pending.id] } : {}),
        /**
         * Read a save reply's `land`. Null when nothing waits; otherwise the
         * block's `id` and a `result`: 'granted', 'refused' (the price is back
         * in the treasury) or 'waiting' (the reply is to a save sent before the
         * click, so another has to be sent). A reply with no `land` is refused:
         * that server takes no price, and would be asked again forever.
         */
        settle(town, land) {
            if (!pending) return null;

            const { id, price } = pending;
            const result = land?.owned.includes(id) ? 'granted'
                : !land || land.asked.includes(id) ? 'refused'
                    : 'waiting';

            if (result === 'refused') town.treasury += price;
            if (result !== 'waiting') pending = null;

            return { id, result };
        },
    };
}
