/**
 * The game's words. The key is the English sentence, so English needs no list;
 * Arabic arrives in the boot JSON from lang/ar.json, which the site pages read
 * too. Pure, so it runs under node.
 */
let words = {};

export const setWords = (list) => { words = list ?? {}; };

// A counted sentence may carry Arabic's six forms, `|` between them, in this order.
const FORMS = ['zero', 'one', 'two', 'few', 'many', 'other'];
const arabic = new Intl.PluralRules('ar');

/** `key` in the current language, with `:name` filled from `params`; `params.n` picks the plural form. */
export function t(key, params = {}) {
    let text = Object.hasOwn(words, key) ? words[key] : key;
    const forms = text.split('|');
    if (forms.length === FORMS.length && typeof params.n === 'number') {
        text = forms[FORMS.indexOf(arabic.select(params.n))];
    }

    return text.replace(/:([a-z]+)/g, (found, name) => (Object.hasOwn(params, name) ? params[name] : found));
}

/** Digits stay 0-9 in both languages, whatever the machine is set to. */
export const num = (n) => n.toLocaleString('en-US');
