// Self-check for resources/js/game/i18n.js. Run: node tests/js/i18n.test.mjs
import assert from 'node:assert/strict';
import { num, setWords, t } from '../../resources/js/game/i18n.js';

// English needs no list: the key is the sentence.
setWords(undefined);
assert.equal(t('Ready'), 'Ready');
assert.equal(t(':n cells', { n: 4 }), '4 cells');
assert.equal(t(':n of :m souks', { n: 1, m: 3 }), '1 of 3 souks');
assert.equal(t('10:30 and :x', {}), '10:30 and :x', 'an unknown name is left alone');

// A translated sentence takes its placeholders in its own order.
setWords({ ':label costs :cost': 'ثمن :label هو :cost' });
assert.equal(t(':label costs :cost', { label: 'البئر', cost: 350 }), 'ثمن البئر هو 350');
assert.equal(t('not in the list'), 'not in the list');

// Six forms, in the order zero, one, two, few, many, other.
setWords({ ':n days': 'صفر|يوم|يومان|:n أيام|:n يومًا|:n يوم' });
for (const [n, want] of [
    [0, 'صفر'], [1, 'يوم'], [2, 'يومان'], [3, '3 أيام'], [10, '10 أيام'],
    [11, '11 يومًا'], [99, '99 يومًا'], [100, '100 يوم'], [103, '103 أيام'],
]) {
    assert.equal(t(':n days', { n }), want, `${n} days`);
}
// Without a count there is no form to pick.
assert.equal(t(':n days'), 'صفر|يوم|يومان|:n أيام|:n يومًا|:n يوم');

// Digits are 0-9 whatever the machine's locale.
assert.equal(num(1234567), '1,234,567');

setWords(undefined);
console.log('i18n.test.mjs: all passed');
