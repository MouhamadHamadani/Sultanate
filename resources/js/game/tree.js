/**
 * The tech tree as markup: a column a branch, three projects down each, the
 * library's below a line, and the chosen one spelled out underneath. A string
 * and nothing else, so node can test it; main.js puts it on the page.
 *
 * Labels and descriptions come from config through Words, never from a player.
 */
import { num, t } from './i18n.js';
import { daysText } from './tick.js';
import { blocker } from './research.js';

const BOX = {
    done: 'border-gold text-gold',
    running: 'border-gold-bright text-gold-bright',
    open: 'border-edge text-parchment hover:border-gold',
    locked: 'border-hairline text-dim opacity-60',
};

/** done, locked (something above or a building is missing) or open. */
function stateOf(why) {
    if (why === 'done') return why;

    return why === 'requires' || why === 'building' ? 'locked' : 'open';
}

/**
 * @param {object} projects boot.research, in config order
 * @param {{points: number, done: string[], now: ?string, ends: ?number}} view
 * @param {{has: {treasury: number, standing: Set<string>}, day: number, rate: number,
 *          chosen: ?string, waiting?: boolean, fallen?: boolean}} more
 */
export function treeHtml(projects, view, { has, day, rate, chosen = null, waiting = false, fallen = false }) {
    const branches = [['water', t('Water')], ['trade', t('Trade')], ['homes', t('Homes')], ['services', t('Services')]];
    const columns = branches.map(([branch]) => Object.entries(projects).filter(([, p]) => p.branch === branch));
    const left = () => daysText(Math.max(0, view.ends - day));
    const cost = (p) => `${t(':n points', { n: num(p.points) })} · ${t(':n coins', { n: num(p.coins) })}`;

    const box = ([id, p] = []) => {
        if (!id) return '<div></div>';
        // As if nothing were running: a locked box stays locked meanwhile.
        const state = view.now === id ? 'running' : stateOf(blocker(id, projects, { ...view, now: null }, has));
        const word = { done: t('researched'), running: left(), open: t('open'), locked: t('locked') }[state];

        return `<button type="button" data-project="${id}" data-state="${state}"
            class="h-full border p-2 text-start ${BOX[state]} ${id === chosen ? 'bg-[#2a2013]' : 'bg-[#150f0a]'}">
            <span class="block text-[12px] leading-snug">${p.label}</span>
            <span class="mt-1 block text-[10px] leading-tight text-muted">${cost(p)}</span>
            <span class="mt-1 block text-[10px] uppercase leading-tight">${word}</span>
        </button>`;
    };
    const row = (depth) => columns.map((column) => box(column[depth])).join('');
    const links = columns.map(() => '<div class="mx-auto h-3 w-px bg-edge"></div>').join('');

    const why = () => {
        const p = projects[chosen];
        const stop = waiting ? 'waiting' : blocker(chosen, projects, view, has);
        const says = {
            waiting: () => t('the research is being saved'),
            done: () => t('researched'),
            running: () => t('done in :days', { days: left() }),
            busy: () => t('another project is running'),
            requires: () => t('first research :name', { name: projects[p.requires].label }),
            building: () => (p.building === 'library' ? t('needs a library') : t('needs a school')),
            points: () => t('not enough points'),
            coins: () => t('not enough coins'),
        }[stop];

        if (says) return `<span class="text-xs text-muted">${says()}</span>`;
        if (fallen) return '';

        return `<button type="button" data-part="start"
            class="bg-gold px-5 py-2 text-sm font-semibold text-ink hover:bg-gold-bright">${t('Start')}</button>`;
    };
    const p = projects[chosen];
    const detail = p
        ? `<div class="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <div class="font-display text-lg text-parchment">${p.label}</div>
                    <p class="text-xs leading-relaxed text-parchment">${p.desc}</p>
                    <p class="mt-1 text-[11px] text-muted">${cost(p)} · ${t('takes :days', { days: daysText(p.days) })}</p>
                </div>
                ${why()}
            </div>`
        : `<p class="text-center text-xs text-muted">${t('Choose a project to see what it does.')}</p>`;

    return `
        <div class="flex items-center justify-between border-b border-hairline px-4 py-3">
            <div>
                <div class="label-mono mb-1">${t('Research')}</div>
                <div class="font-display text-xl text-parchment">${t(':n points', { n: num(Math.floor(view.points)) })}
                    <span class="ms-2 text-sm text-muted">${t('+:n a day', { n: rate })}</span></div>
                ${rate ? '' : `<div class="mt-1 text-[11px] text-rust">${t('Build a school to earn points.')}</div>`}
            </div>
            <button type="button" data-part="close" class="px-1 text-lg leading-none text-[#4a3d29] hover:text-parchment"
                    title="${t('Close')}">×</button>
        </div>

        <div class="grid grid-cols-4 gap-x-2 px-4 py-3">
            ${branches.map(([, name]) => `<div class="label-mono pb-2 text-center">${name}</div>`).join('')}
            ${row(0)}${links}${row(1)}${links}
            <div class="col-span-4 flex items-center gap-2 text-[11px] text-muted">
                <span class="h-px flex-1 bg-edge"></span>${t('Library')}<span class="h-px flex-1 bg-edge"></span>
            </div>
            ${links}${row(2)}
        </div>

        <div class="border-t border-hairline bg-[#150f0a] px-4 py-3">${detail}</div>`;
}
