/**
 * Which goal rewards this page has added to its treasury.
 *
 * The server offers a reward until a save names it in `claimed`, and that save
 * carries the treasury it was added to. So a page adds each one once (`take`)
 * and names everything it has added in every save (`ids`): a lost or refused
 * save leaves the reward pending for the next page, a stored one retires it,
 * and the server ignores ids it has already retired.
 */
export function createClaims() {
    const taken = new Set();

    /** The rewards in `pending` this page has not added yet. */
    const take = (pending = []) => {
        const fresh = pending.filter((reward) => !taken.has(reward.id));
        fresh.forEach((reward) => taken.add(reward.id));

        return fresh;
    };

    return {
        take,
        /**
         * take(), with the coins added to `town.treasury`. A fallen town is never
         * paid, though its save replies can still list rewards.
         */
        pay(town, pending, fallen) {
            const rewards = fallen ? [] : take(pending);
            const coins = rewards.reduce((sum, r) => sum + r.reward, 0);
            town.treasury += coins;

            return { rewards, coins };
        },
        ids: () => [...taken],
    };
}
