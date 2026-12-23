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

    return {
        /** The rewards in `pending` this page has not added yet. */
        take(pending = []) {
            const fresh = pending.filter((reward) => !taken.has(reward.id));
            fresh.forEach((reward) => taken.add(reward.id));

            return fresh;
        },
        ids: () => [...taken],
    };
}
