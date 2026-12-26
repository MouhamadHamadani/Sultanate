/**
 * Which pointer gestures count as a tap or click on the map.
 * Run with:
 *   node tests/js/gesture.test.mjs
 */
import assert from 'node:assert/strict';
import { createTap } from '../../resources/js/game/gesture.js';

const tap = createTap();
const mouse = (dx) => {
    tap.down(1, 100, 100, 'mouse', true);

    return tap.up(1, 100 + dx, 100);
};
const finger = (dx) => {
    tap.down(7, 100, 100, 'touch', true);

    return tap.up(7, 100 + dx, 100);
};

assert.equal(mouse(0), true, 'a click places');
assert.equal(mouse(5), true);
assert.equal(mouse(6), false, 'a drag orbits');
assert.equal(finger(11), true, 'a finger drifts further than a mouse');
assert.equal(finger(12), false);

// Two fingers pan or pinch: neither lifting places, whichever lifts first.
for (const order of [[2, 3], [3, 2]]) {
    tap.down(2, 0, 0, 'touch', true);
    tap.down(3, 50, 0, 'touch', false);
    for (const id of order) assert.equal(tap.up(id, id === 2 ? 0 : 50, 0), false, `finger ${id}`);
    assert.equal(finger(0), true, 'the next tap works again');
}

// The browser took the gesture over.
tap.down(4, 0, 0, 'touch', true);
tap.cancel(4);
assert.equal(tap.up(4, 0, 0), false);

// A pointer that never lifted does not spoil what comes after.
tap.down(5, 0, 0, 'touch', true);
assert.equal(finger(0), true);

assert.equal(tap.up(99, 0, 0), false, 'an up with no down is nothing');

console.log('gesture: all assertions passed');
