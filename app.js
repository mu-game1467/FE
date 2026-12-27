/* ------------------------------------------------------------------ *
 * app.js - FE(Banshisenko) static database
 * No build step, no dependencies: plain ES2017 + fetch.
 * ------------------------------------------------------------------ */

const STATS = [
    { key: 'hp',  label: 'HP' },
    { key: 'str', label: '力' },
    { key: 'mag', label: '魔力' },
    { key: 'spd', label: '速さ' },
    { key: 'dex', label: '技' },
    { key: 'def', label: '守備' },
    { key: 'res', label: '魔防' },
    { key: 'lck', label: '幸運' },
    { key: 'cha', label: '魅力' }
];

const ROUTES = [
    { id: 'kai',      label: 'カイ編' },
    { id: 'dietrich', label: 'ディートリヒ編' },
    { id: 'theodora', label: 'セオドラ編' },
    { id: 'reda',     label: 'レダ編' },
    { id: 'savior',   label: '救世主編' }
];

const TIER_ORDER = ['基本職', '初級職', '中級職', '上級職', '最上級職', '神将職'];

const PAGES = {
    characters: { file: 'data/characters.json', icon: '👤', label: 'キャラクター' },
    classes:    { file: 'data/classes.json',    icon: '⚔️', label: '兵種' },
    skills:     { file: 'data/skills.json',     icon: '✨', label: 'スキル' },
    items:      { file: 'data/items.json',      icon: '📦', label: 'アイテム' },
    gear:       { file: 'data/gear.json',       icon: '🛡️', label: '装備品' },
    weapons:    { file: 'data/weapons.json',    icon: '🗡️', label: '武器' },
    arts:       { file: 'data/arts.json',       icon: '💥', label: '戦技' },
    magic:      { file: 'data/magic.json',      icon: '🔮', label: '魔法' },
    events:     { file: 'data/events.json',     icon: '📜', label: '隠しイベント' },
    growth:     { file: 'data/characters.json', icon: '📈', label: '成長確認' }
};

const state = {
    type: null,
    data: [],
    query: '',
    sort: 'default',
    view: 'cards',
    tableRoute: 'kai',
    tableOrder: 'both',
    // { min, max } the growth bars are drawn against, derived from the data
    scale: null,
    // gojūon row id used by the a-z jump row ('' = no filter)
    initial: '',
    // 所属・勢力の絞り込み。'' = すべて、'none' = 所属の記載が無いもの
    faction: '',
    // ids of the characters picked for the side-by-side comparison
    compare: [],
    // search text per record, aligned with `data`; see buildHaystacks
    haystack: null,
    // hidden-event page: which route's sections to show ('all' = every route)
    eventRoute: 'all',
    // characters, kept loaded on every list page so the skills renderer can link
    // each holder back to their character page
    characters: null,
    // growth checker: unit pick, class path, entered values ('' = nothing picked)
    growth: { charId: '', segments: [], currentLevel: 1, criterion: 'total', values: null },
    // growth checker: only the units whose join stats are known
    growthCharacters: null,
    growthClasses: null
};

/* ------------------------------------------------------------ helpers -- */

/** スカウト交渉の難易度。データ側のキーは low / mid / high / super */
const NEGOTIATION_LABELS = { low: '低', mid: '中', high: '高', super: '超' };

function esc(value) {
    if (value === null || value === undefined) return '';
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Site root, read off the stylesheet's own URL (always <root>/styles.css).
 * The data files store site-root-relative asset paths, but a page can sit one
 * or two directories deep, so letting the browser resolve them against the
 * document would 404 on the character detail pages.
 */
const SITE_ROOT = (() => {
    const link = document.querySelector('link[rel="stylesheet"]');
    const href = (link && link.href) || '';
    const i = href.lastIndexOf('styles.css');
    return i === -1 ? '' : href.slice(0, i);
})();

function assetUrl(path) {
    if (!path) return '';
    if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.charAt(0) === '/') return path;
    return SITE_ROOT + path;
}

function get(type) { return PAGES[type] || { file: '', icon: '📄', label: '' }; }

function currentType() {
    const path = window.location.pathname;
    const found = Object.keys(PAGES).find((key) => path.includes(key));
    return found || null;
}

function listElement(type) {
    return (
        document.getElementById(`${type}-list`) ||
        document.getElementById(`${type.replace(/s$/, '')}-list`)
    );
}

/** lowercase text of every searchable value of a record */
function haystack(item) {
    const parts = [];
    const walk = (value) => {
        if (value === null || value === undefined) return;
        if (Array.isArray(value)) { value.forEach(walk); return; }
        if (typeof value === 'object') { Object.values(value).forEach(walk); return; }
        parts.push(String(value));
    };
    walk(item);
    // 難易度のキーは英語なので、日本語のラベルも検索対象に含める
    walkNegotiationLabels(item, parts);
    return parts.join(' ').toLowerCase();
}

/** レコード内の交渉難易度を検索用の文字列へ足す */
function walkNegotiationLabels(value, parts) {
    if (value === null || value === undefined) return;
    if (Array.isArray(value)) { value.forEach((v) => walkNegotiationLabels(v, parts)); return; }
    if (typeof value === 'object') {
        Object.entries(value).forEach(([key, val]) => {
            if (key === 'negotiation_difficulty' && val) parts.push(NEGOTIATION_LABELS[val] || val);
            walkNegotiationLabels(val, parts);
        });
    }
}

/**
 * Search text for every record, built once after load. Building it per
 * keystroke meant re-walking every field of every record on each character
 * typed; with 64 records that was fine, but it grows with the data set.
 */
function buildHaystacks(items) {
    return (items || []).map((item) => haystack(item));
}

function matchesQuery(item, index) {
    if (!state.query) return true;
    const pre = state.haystack;
    const text = pre ? pre[index] : null;
    return (text === null || text === undefined ? haystack(item) : text).includes(state.query);
}

/**
 * Gojūon rows for the jump strip. Almost every name in this game starts with
 * katakana, so the first character is folded to hiragana and matched against
 * the row's kana; anything else lands in 'other'. The voiced and semi-voiced
 * forms have to be listed explicitly - without them ジ, ダ, ベ and friends
 * would fall through to 'other' and the row counts would be badly wrong.
 */
const KANA_ROWS = [
    { id: 'a', label: 'あ', kana: 'あいうえお' },
    { id: 'k', label: 'か', kana: 'かきくけこがぎぐげご' },
    { id: 's', label: 'さ', kana: 'さしすせそざじずぜぞ' },
    { id: 't', label: 'た', kana: 'たちつてとだぢづでど' },
    { id: 'n', label: 'な', kana: 'なにぬねの' },
    { id: 'h', label: 'は', kana: 'はひふへほばびぶべぼぱぴぷぺぽ' },
    { id: 'm', label: 'ま', kana: 'まみむめも' },
    { id: 'y', label: 'や', kana: 'やゆよ' },
    { id: 'r', label: 'ら', kana: 'らりるれろ' },
    { id: 'w', label: 'わ', kana: 'わをん' },
    { id: 'other', label: '他', kana: '' }
];

function kanaRow(name) {
    const ch = (name || '').charAt(0);
    if (!ch) return 'other';
    let code = ch.charCodeAt(0);
    // katakana -> hiragana is a fixed 0x60 offset
    if (code >= 0x30A1 && code <= 0x30F6) code -= 0x60;
    const hira = String.fromCharCode(code);
    for (let i = 0; i < KANA_ROWS.length; i++) {
        if (KANA_ROWS[i].kana && KANA_ROWS[i].kana.indexOf(hira) !== -1) return KANA_ROWS[i].id;
    }
    return 'other';
}

function matchesInitial(item) {
    if (!state.initial) return true;
    return kanaRow(item.name) === state.initial;
}

/** 所属・勢力で絞り込む。'none' は出典に記載が無いキャラクター用 */
function matchesFaction(item) {
    if (!state.faction) return true;
    if (state.faction === 'none') return !item.faction;
    return item.faction === state.faction;
}

/**
 * 所属セレクトの選択肢。データ中の所属を五十音順で並べ、
 * 記載の無いキャラクター用の「記載なし」を末尾に添える。
 */
function factionOptions() {
    const seen = new Set();
    (state.data || []).forEach((c) => { if (c.faction) seen.add(c.faction); });
    const options = [{ value: '', label: 'すべて' }];
    Array.from(seen).sort((a, b) => a.localeCompare(b, 'ja'))
        .forEach((f) => options.push({ value: f, label: f }));
    if ((state.data || []).some((c) => !c.faction)) {
        options.push({ value: 'none', label: '記載なし' });
    }
    return options;
}

/**
 * A-z jump strip. Only rows that actually occur in the data are offered, so
 * there are no dead buttons.
 */
function renderJump() {
    const jump = document.getElementById('jump');
    if (!jump) return;
    const inUse = new Set(state.data.map((d) => kanaRow(d.name)));
    jump.innerHTML = `
        <div class="jump-inner" role="group" aria-label="あ行で絞り込む">
            <button type="button" class="jump-btn${state.initial ? '' : ' is-active'}" data-initial="">すべて</button>
            ${KANA_ROWS.filter((r) => inUse.has(r.id)).map((r) =>
                `<button type="button" class="jump-btn${state.initial === r.id ? ' is-active' : ''}" data-initial="${esc(r.id)}">${esc(r.label)}</button>`
            ).join('')}
        </div>`;
}

function statValue(source, key) {
    if (!source) return null;
    const value = source[key];
    return typeof value === 'number' ? value : null;
}

/**
 * The { min, max } every bar of one data set is drawn against. It is derived
 * from the data on purpose: a hard-coded scale below the real maximum silently
 * clamps the longest bars, so e.g. 25 and 30 both render at 100% and look
 * identical. One shared scale for the whole set also keeps bars comparable
 * from card to card.
 */
function rateScale(items) {
    let min = 0;
    let max = 0;
    (items || []).forEach((item) => {
        const rates = (item && (item.growth_rates || item.growth_bonus)) || null;
        if (!rates) return;
        STATS.forEach((s) => {
            const value = statValue(rates, s.key);
            if (value === null) return;
            if (value < min) min = value;
            if (value > max) max = value;
        });
    });
    return { min, max: max > min ? max : 1 };
}

/**
 * One bar. Nothing is clamped: a value above the scale would be cut off and
 * two different values would render the same length. When the scale dips below
 * zero the track is split at 0, so a negative growth rate reads as a bar on the
 * left of the line instead of an empty track indistinguishable from 0.
 */
function statBar(label, value, scale) {
    const lo = scale && typeof scale.min === 'number' ? scale.min : 0;
    const hi = scale && typeof scale.max === 'number' && scale.max > lo ? scale.max : 1;
    const span = hi - lo;
    const zero = ((0 - lo) / span) * 100;
    const at = Math.max(0, Math.min(100, ((value - lo) / span) * 100));
    const left = Math.min(at, zero);
    const width = Math.abs(at - zero);
    const split = lo < 0 ? ' is-split' : '';
    return `
        <div class="statbar">
            <span class="statbar-label">${esc(label)}</span>
            <span class="statbar-track${split}" style="--zero:${zero.toFixed(2)}%"><span class="statbar-fill${value < 0 ? ' neg' : ''}" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%"></span></span>
            <span class="statbar-value">${esc(value)}</span>
        </div>`;
}

function growthGrid(rates, scale) {
    if (!rates) return '';
    const split = scale && scale.min < 0 ? ' is-split' : '';
    return `<div class="statgrid${split}">${STATS.map((s) => {
        const value = statValue(rates, s.key);
        if (value === null) return '';
        return statBar(s.label, value, scale);
    }).join('')}</div>`;
}

function tagList(values, className) {
    if (!values) return '';
    const list = Array.isArray(values) ? values : [values];
    if (!list.length) return '';
    return `<div class="taglist">${list
        .map((v) => `<span class="tag ${className || ''}">${esc(v)}</span>`)
        .join('')}</div>`;
}

/**
 * Key/value block. `raw` keeps pre-escaped markup (used where a value carries
 * its own <strong> markup, e.g. skill name + effect).
 */
function rows(pairs, raw) {
    const cells = pairs
        .filter(([, value]) => value !== null && value !== undefined && value !== '')
        .map(([label, value]) => `
            <div class="kv">
                <span class="kv-label">${esc(label)}</span>
                <span class="kv-value">${raw ? value : esc(value)}</span>
            </div>`);
    return cells.length ? `<div class="kvs">${cells.join('')}</div>` : '';
}

function emptyState(message) {
    return `
        <div class="card empty">
            <div class="card-image">${get(state.type).icon}</div>
            <div class="card-content">
                <h3 class="card-name">${esc(message)}</h3>
                <p class="muted">条件に合うデータがありません</p>
            </div>
        </div>`;
}


/* --------------------------------------------------------- characters -- */

/**
 * Portrait block. The images are ~466px squares and are always displayed well
 * below that (128px in the list, 210px on the detail page), so they are scaled
 * down and stay sharp. The box comes from CSS, so no width/height attributes
 * are emitted and there is no layout shift. When a record carries no image the
 * name's first character stands in, so a card keeps its shape.
 */
function characterFigure(item, extraClass) {
    const cls = 'card-figure' + (extraClass ? ' ' + extraClass : '');
    if (item.image) {
        return `<div class="${cls}">` +
            `<img src="${esc(assetUrl(item.image))}" alt="${esc(item.name)}" ` +
            `loading="lazy" decoding="async"></div>`;
    }
    return `<div class="${cls} is-empty" aria-hidden="true">${esc((item.name || '?').charAt(0))}</div>`;
}

/**
 * Small portrait for a table's name cell. Decorative only (alt is empty)
 * because the name sits right beside it.
 */
function characterAvatar(item) {
    if (!item.image) return '';
    return `<img class="avatar" src="${esc(assetUrl(item.image))}" alt="" loading="lazy" decoding="async">`;
}

function renderCharacter(item) {
    const growth = item.growth_rates || {};

    const badges = [];
    if (item.gender) badges.push(`<span class="tag">${esc(item.gender)}</span>`);
    if (item.faction) badges.push(`<span class="tag tag-faction">${esc(item.faction)}</span>`);
    if (item.blaze_type) badges.push(`<span class="tag tag-blaze">${esc(item.blaze_type)}</span>`);
    if (item.blaze_skill) badges.push(`<span class="tag tag-blaze">${esc(item.blaze_skill)}</span>`);
    if (item.blaze_arts) badges.push(`<span class="tag tag-blaze">${esc(item.blaze_arts)}</span>`);
    if (item.class_fixed) badges.push('<span class="tag">兵種固定</span>');
    if (item.level_fixed) badges.push('<span class="tag">レベル固定</span>');

    const skills = [];
    if (item.personal_skill) {
        skills.push(`
            <div class="kv">
                <span class="kv-label">個人スキル</span>
                <span class="kv-value"><strong>${esc(item.personal_skill.name)}</strong>${item.personal_skill.effect ? `<br><span class="muted">${esc(item.personal_skill.effect)}</span>` : ''}</span>
            </div>`);
    }
    (item.blood_seals || []).forEach((seal) => {
        skills.push(`
            <div class="kv">
                <span class="kv-label">血印</span>
                <span class="kv-value"><strong>${esc(seal.name)}</strong>${seal.effect ? `<br><span class="muted">${esc(seal.effect)}</span>` : ''}</span>
            </div>`);
    });

    return `
        <article class="card" data-id="${esc(item.id)}">
            <div class="card-content">
                <header class="card-head">
                    ${characterFigure(item, 'card-portrait')}
                    <div class="card-id">
                        <h3 class="card-name"><a href="${encodeURIComponent(item.id)}/">${esc(item.name)}</a></h3>
                        <div class="taglist">${badges.join('')}</div>
                    </div>
                    <button type="button" class="cmp-btn${isCompared(item.id) ? ' is-on' : ''}" data-cmp="${esc(item.id)}" aria-pressed="${isCompared(item.id) ? 'true' : 'false'}">${isCompared(item.id) ? '選択中' : '比較'}</button>
                </header>

                <div class="card-block">
                    <h4>成長率 <span class="muted">合計 ${esc(growth.total)}</span></h4>
                    ${growthGrid(growth, state.scale)}
                </div>

                ${skills.length ? `<div class="card-block"><h4>固有</h4><div class="kvs">${skills.join('')}</div></div>` : ''}

                ${item.forte_skills || item.weak_skills ? `
                <div class="card-block">
                    <h4>技能</h4>
                    ${item.forte_skills ? `<p class="skillline"><span class="skill-tag">得意</span>${tagList(item.forte_skills)}</p>` : ''}
                    ${item.weak_skills ? `<p class="skillline"><span class="skill-tag weak">苦手</span>${tagList(item.weak_skills)}</p>` : ''}
                </div>` : ''}

                ${item.recruit ? `
                <div class="card-block">
                    <h4>加入条件</h4>
                    <table class="mini">
                        <thead><tr><th>ルート</th><th>方式</th><th>名声</th><th>支援</th><th>交渉</th><th>その他</th></tr></thead>
                        <tbody>
                        ${ROUTES.filter((r) => item.recruit[r.id]).map((r) => {
                            const e = item.recruit[r.id];
                            const other = [e.part, e.stage, e.place, e.condition, e.note]
                                .filter(Boolean).join(' / ');
                            return `<tr>
                                <td>${esc(r.label)}</td>
                                <td>${esc(e.method || '')}</td>
                                <td class="num">${e.fame_level === undefined ? '' : esc(e.fame_level)}</td>
                                <td class="num">${e.support_level === undefined ? '' : esc(e.support_level)}</td>
                                <td>${negotiationCell(e)}</td>
                                <td class="muted">${esc(other)}</td>
                            </tr>`;
                        }).join('')}
                        </tbody>
                    </table>
                </div>` : ''}

                ${rows([
                    ['好きなもの', item.favorites]
                ])}
            </div>
        </article>`;
}

/* the "hayakabe" view: one row per unit, one column per route */
function renderRecruitTable(list) {
    return `
        <div class="tablewrap">
            <table class="hayakabe">
                <thead>
                    <tr>
                        <th class="sticky">キャラ</th>
                        ${ROUTES.map((r) => `<th class="${r.id === state.tableRoute ? 'is-active' : ''}">${esc(r.label)}</th>`).join('')}
                    </tr>
                </thead>
                <tbody>
                ${list.map((item) => `
                    <tr>
                        <th class="sticky"><a href="${encodeURIComponent(item.id)}/">${esc(item.name)}</a></th>
                        ${ROUTES.map((r) => {
                            const e = (item.recruit || {})[r.id];
                            const active = r.id === state.tableRoute ? ' class="is-active"' : '';
                            if (!e) return `<td class="na"${active}>-</td>`;
                            if (e.method === '対象外') return `<td class="na"${active}>対象外</td>`;
                            if (e.fame_level === undefined) {
                                return `<td${active}><span class="cell-main">${esc(e.method || '')}</span><span class="cell-sub">${esc([e.part, e.stage].filter(Boolean).join(' '))}</span></td>`;
                            }
                            return `<td${active}>
                                <span class="cell-main">名声${esc(e.fame_level)} / 支援${esc(e.support_level)}</span>
                                <span class="cell-sub">${esc([e.stage, e.place].filter(Boolean).join(' '))}</span>
                            </td>`;
                        }).join('')}
                    </tr>`).join('')}
                </tbody>
            </table>
        </div>`;
}

/* ------------------------------------------------- growth-rate table -- */

/**
 * Columns the growth table can sort by. 'total' is a derived column, so it
 * lives here rather than in STATS (which drives the bars).
 */
const GROWTH_SORT_KEYS = new Set(['name', 'total'].concat(STATS.map((s) => s.key)));

/**
 * Which column the current sort belongs to, as { key, dir }.
 * 'default' (data order) has no column, so no header is marked.
 * `state.sort` stays the single source of truth: the sort select and the
 * table headers are two views of the same value.
 */
function growthSortState() {
    const mode = state.sort;
    if (mode === 'name' || mode === 'name-desc') {
        return { key: 'name', dir: mode === 'name' ? 'asc' : 'desc' };
    }
    if (mode.endsWith('-asc') && GROWTH_SORT_KEYS.has(mode.slice(0, -4))) {
        return { key: mode.slice(0, -4), dir: 'asc' };
    }
    if (GROWTH_SORT_KEYS.has(mode)) return { key: mode, dir: 'desc' };
    return { key: null, dir: null };
}

/** header cell; clicking it flips that column between ascending/descending */
function growthHeadCell(key, label, extraClass) {
    const current = growthSortState();
    const active = current.key === key;
    const cls = ['sortable', extraClass || ''];
    if (active) cls.push('is-active');
    const mark = active ? (current.dir === 'asc' ? ' ▲' : ' ▼') : '';
    const aria = active ? (current.dir === 'asc' ? 'ascending' : 'descending') : 'none';
    return `<th class="${cls.join(' ').trim()}" aria-sort="${aria}">` +
        `<button type="button" data-sort="${esc(key)}">${esc(label)}${mark}</button></th>`;
}

function applyGrowthSort(key) {
    const current = growthSortState();
    const dir = current.key === key
        ? (current.dir === 'desc' ? 'asc' : 'desc')
        : (key === 'name' ? 'asc' : 'desc');
    state.sort = dir === 'asc'
        ? (key === 'name' ? 'name' : `${key}-asc`)
        : (key === 'name' ? 'name-desc' : key);
    const select = document.getElementById('sort');
    if (select) select.value = state.sort;
    renderList();
}

/* one row per unit: name plus the nine growth rates, frozen header */
function renderNameGrowthTable(list) {
    return `
        <div class="tablewrap">
            <table class="namegrowth">
                <thead>
                    <tr>
                        ${growthHeadCell('name', '名前', 'sticky')}
                        ${STATS.map((s) => growthHeadCell(s.key, s.label, 'num')).join('')}
                        ${growthHeadCell('total', '合計', 'num col-total')}
                    </tr>
                </thead>
                <tbody>
                ${list.map((item) => {
                    const growth = item.growth_rates || {};
                    return `<tr>
                        <th class="sticky">${characterAvatar(item)}<a href="${encodeURIComponent(item.id)}/">${esc(item.name)}</a></th>
                        ${STATS.map((s) => `<td class="num">${esc(statValue(growth, s.key))}</td>`).join('')}
                        <td class="num col-total">${esc(growth.total)}</td>
                    </tr>`;
                }).join('')}
                </tbody>
            </table>
        </div>`;
}


/* --------------------------------------------------- character compare -- */

const COMPARE_MAX = 4;
const COMPARE_KEY = 'fe.compare.v1';

/** selection survives a reload; localStorage can throw in private mode */
function loadCompare() {
    try {
        const raw = window.localStorage.getItem(COMPARE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
            state.compare = parsed.filter((id) => typeof id === 'string').slice(0, COMPARE_MAX);
        }
    } catch (error) { /* no storage: the selection just does not persist */ }
}

function saveCompare() {
    try { window.localStorage.setItem(COMPARE_KEY, JSON.stringify(state.compare)); } catch (error) { /* ignore */ }
}

function compareItems() {
    return state.compare
        .map((id) => state.data.find((c) => c.id === id))
        .filter(Boolean);
}

function isCompared(id) {
    return state.compare.indexOf(id) !== -1;
}

/** returns false when the tray is already full, so the caller can say so */
function toggleCompare(id) {
    const at = state.compare.indexOf(id);
    if (at !== -1) {
        state.compare.splice(at, 1);
        saveCompare();
        renderList();
        return true;
    }
    if (state.compare.length >= COMPARE_MAX) return false;
    state.compare.push(id);
    saveCompare();
    renderList();
    return true;
}

function compareCell(value, isBest) {
    if (value === null || value === undefined || value === '') return '<td class="num is-blank">-</td>';
    return `<td class="num${isBest ? ' is-best' : ''}">${esc(value)}</td>`;
}

function renderCompare() {
    const items = compareItems();
    if (!items.length) {
        return `<div class="cmp-empty">
            <p>カード右上の「比較」を押すと、ここに並びます。</p>
            <p class="muted">一度に ${COMPARE_MAX} 人まで選べます。選択はこの端末に保存されます。</p>
        </div>`;
    }

    const growthOf = (c) => c.growth_rates || {};
    const best = {};
    STATS.forEach((s) => {
        let m = -Infinity;
        items.forEach((c) => {
            const v = statValue(growthOf(c), s.key);
            if (v !== null && v > m) m = v;
        });
        best[s.key] = m;
    });
    let bestTotal = -Infinity;
    items.forEach((c) => {
        const v = statValue(growthOf(c), 'total');
        if (v !== null && v > bestTotal) bestTotal = v;
    });

    const header = items.map((c) => `
        <th class="cmp-head">
            <a href="${encodeURIComponent(c.id)}/">
                ${characterFigure(c, 'cmp-portrait')}
                <span class="cmp-name">${esc(c.name)}</span>
            </a>
        </th>`).join('');

    const statRows = STATS.map((s) => `
        <tr>
            <th class="sticky">${esc(s.label)}</th>
            ${items.map((c) => {
                const v = statValue(growthOf(c), s.key);
                return compareCell(v, v !== null && v === best[s.key]);
            }).join('')}
        </tr>`).join('');

    function textRow(label, pick) {
        const cells = items.map((c) => {
            const v = pick(c);
            return `<td>${v ? esc(v) : '<span class="is-blank">-</span>'}</td>`;
        }).join('');
        return `<tr><th class="sticky">${esc(label)}</th>${cells}</tr>`;
    }

    return `
        <div class="tablewrap">
            <table class="cmptable">
                <thead><tr><th class="sticky">項目</th>${header}</tr></thead>
                <tbody>
                    ${statRows}
                    <tr>
                        <th class="sticky">合計</th>
                        ${items.map((c) => {
                            const v = statValue(growthOf(c), 'total');
                            return compareCell(v, v !== null && v === bestTotal);
                        }).join('')}
                    </tr>
                    ${textRow('性別', (c) => c.gender)}
                    ${textRow('個人スキル', (c) => (c.personal_skill || {}).name)}
                    ${textRow('血印', (c) => (c.blood_seals || []).map((b) => b.name).join(' / '))}
                    ${textRow('得意', (c) => (c.forte_skills || []).join(' / '))}
                    ${textRow('苦手', (c) => (c.weak_skills || []).join(' / '))}
                </tbody>
            </table>
        </div>
        <div class="cmp-actions">
            <button type="button" class="copy-btn" id="cmp-clear">選択をすべて解除</button>
        </div>`;
}

/* the tray that follows you down the page while picking characters */
function renderCompareTray() {
    const tray = document.getElementById('cmp-tray');
    if (!tray) return;
    const items = compareItems();
    if (!items.length || state.view === 'compare') {
        tray.hidden = true;
        tray.innerHTML = '';
        return;
    }
    tray.hidden = false;
    tray.innerHTML = `
        <div class="cmp-tray-inner">
            <span class="cmp-tray-label">比較 <strong>${items.length}</strong>/${COMPARE_MAX}</span>
            <div class="cmp-tray-items">
                ${items.map((c) => `
                    <button type="button" class="cmp-chip" data-cmp="${esc(c.id)}" title="${esc(c.name)} を外す">
                        ${c.image ? `<img class="avatar" src="${esc(assetUrl(c.image))}" alt="">` : ''}
                        <span>${esc(c.name)}</span>
                        <span class="cmp-x" aria-hidden="true">×</span>
                    </button>`).join('')}
            </div>
            <button type="button" class="copy-btn" id="cmp-go">比較する</button>
        </div>`;
}

/* -------------------------------------------------------------- theme -- */

const THEME_KEY = 'fe.theme';

/** 'dark' | 'light' | '' (empty = follow the OS) */
function storedTheme() {
    try { return window.localStorage.getItem(THEME_KEY) || ''; } catch (error) { return ''; }
}

function effectiveTheme() {
    const saved = storedTheme();
    if (saved === 'dark' || saved === 'light') return saved;
    return (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
}

function applyTheme(theme) {
    // '' means "follow the OS", which still has to resolve to a concrete value
    // because the dark rules are keyed on [data-theme="dark"]
    const resolved = (theme === 'dark' || theme === 'light') ? theme : effectiveTheme();
    document.documentElement.setAttribute('data-theme', resolved);
    const button = document.getElementById('theme-toggle');
    if (button) {
        const dark = resolved === 'dark';
        button.textContent = dark ? '☀' : '☾';
        button.setAttribute('aria-label', dark ? 'ライトモードにする' : 'ダークモードにする');
        button.title = button.getAttribute('aria-label');
    }
}

function toggleTheme() {
    const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
    try { window.localStorage.setItem(THEME_KEY, next); } catch (error) { /* ignore */ }
    applyTheme(next);
}

/** the switch lives in the banner, created here so no page needs editing */
function mountThemeToggle() {
    const header = document.querySelector('body > header');
    if (!header || document.getElementById('theme-toggle')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'theme-toggle';
    button.className = 'theme-toggle';
    button.addEventListener('click', toggleTheme);
    header.appendChild(button);
}

/* ------------------------------------------------------------ classes and lists -- */

function renderClass(item) {
    const badges = [];
    if (item.tier) badges.push(`<span class="tag tag-class">${esc(item.tier)}</span>`);
    if (item.movement !== undefined) badges.push(`<span class="tag">移動力 ${esc(item.movement)}</span>`);
    if (item.move_type) badges.push(`<span class="tag">${esc(item.move_type)}</span>`);
    if (item.tp !== undefined) badges.push(`<span class="tag">TP ${esc(item.tp)}</span>`);

    return `
        <article class="card" data-id="${esc(item.id)}">
            <div class="card-content">
                <header class="card-head">
                    <h3 class="card-name"><a href="${encodeURIComponent(item.id)}/">${esc(item.name)}</a></h3>
                    <div class="taglist">${badges.join('')}</div>
                </header>

                ${item.growth_bonus ? `
                <div class="card-block">
                    <h4>成長ボーナス</h4>
                    ${growthGrid(item.growth_bonus, state.scale)}
                </div>` : ''}

                ${item.description ? `<p class="muted desc">${esc(item.description)}</p>` : ''}

                ${rows([
                    ['兵種スキル', item.class_skill],
                    ['マスタースキル', item.master_skill],
                    ['熟練度', item.weapon_exp_bonus],
                    ['主要技能', item.required_skills],
                    ['選択技能', item.skill_caps],
                    ['解放条件', [item.unlock_item, item.unlock_note].filter(Boolean).join(' / ')]
                ])}

                ${item.usable_skills ? `
                <div class="card-block">
                    <h4>使用可能技能</h4>
                    ${tagList(item.usable_skills)}
                </div>` : ''}
            </div>
        </article>`;
}

function renderSkill(item, characters) {
    const extras = rows([
        ['習得', item.obtain],
        ['威力', item.power],
        ['射程', item.range],
        ['命中', item.hit],
        ['必殺', item.critical],
        ['補正', item.stat_bonus],
        ['発動条件', item.source]
    ]);
    return `
        <article class="card" data-id="${esc(item.id)}">
            <div class="card-content">
                <header class="card-head">
                    <h3 class="card-name">${esc(item.name)}</h3>
                    ${item.type ? `<div class="taglist"><span class="tag">${esc(item.type)}</span></div>` : ''}
                </header>
                ${item.effect ? `<p class="effect">${esc(item.effect)}</p>` : ''}
                ${extras}
                ${blazeValueNote(item)}
                ${ownerLinks(item.owners, characters)}
            </div>
        </article>`;
}

function renderItem(item) {
    const skip = new Set(['id', 'name', 'image']);
    const pairs = Object.keys(item)
        .filter((key) => !skip.has(key) && item[key] !== null && item[key] !== undefined && item[key] !== '')
        .map((key) => [key, Array.isArray(item[key]) ? item[key].join(' / ') : item[key]]);
    return `
        <article class="card" data-id="${esc(item.id || item.name)}">
            <div class="card-content">
                <header class="card-head">
                    <h3 class="card-name">${esc(item.name)}</h3>
                </header>
                ${rows(pairs)}
            </div>
        </article>`;
}

/** Equipment: the stat block is shown as labelled numbers, not raw keys. */
const GEAR_STAT_LABELS = [
    { key: 'weight', label: '重さ' },
    { key: 'def', label: '守備' },
    { key: 'mag', label: '魔力' },
    { key: 'res', label: '魔防' },
    { key: 'hit', label: '命中' },
    { key: 'avoid', label: '回避' },
    { key: 'curse', label: '怨呪' }
];

function renderGear(item) {
    const stats = item.stats || {};
    const tags = [];
    if (item.kind) tags.push(`<span class="tag">${esc(item.kind)}</span>`);
    if (item.rarity) tags.push(`<span class="tag tag-class">${esc(item.rarity)}</span>`);

    const numbers = GEAR_STAT_LABELS
        .filter((s) => typeof stats[s.key] === 'number')
        .map((s) => `<div class="kv"><span class="kv-label">${esc(s.label)}</span><span class="kv-value">${stats[s.key] > 0 ? '+' : ''}${esc(stats[s.key])}</span></div>`)
        .join('');

    return `
        <article class="card" data-id="${esc(item.name)}">
            <div class="card-content">
                <header class="card-head">
                    <h3 class="card-name">${esc(item.name)}</h3>
                    <div class="taglist">${tags.join('')}</div>
                </header>
                ${numbers ? `<div class="card-block"><h4>数値</h4><div class="kvs">${numbers}</div></div>` : ''}
                ${item.effect ? `<p class="effect">${esc(item.effect)}</p>` : ''}
            </div>
        </article>`;
}

/**
 * 武器・戦技・魔法は「名前・系統タグ・数値・効果文」で構成される。
 * 数値はラベル付きの行にまとめ、系統タグで絞り込めるようにする。
 */
const COMBAT_STAT_LABELS = [
    { key: 'power', label: '威力' },
    { key: 'hit', label: '命中' },
    { key: 'crit', label: '必殺' },
    { key: 'avoid', label: '回避' },
    { key: 'weight', label: '重さ' },
    { key: 'range', label: '射程' },
    { key: 'uses', label: '回数' },
    { key: 'cost', label: '消費' },
    { key: 'durability', label: '耐久値' },
    { key: 'curse_power', label: '怨呪力' }
];

/** 数値項目を「ラベル: 値」の並びで表示する。値が無い項目は省く。 */
function statRows(item) {
    return COMBAT_STAT_LABELS
        .filter((s) => item[s.key] !== undefined && item[s.key] !== null && item[s.key] !== '')
        .map((s) => `<div class="kv"><span class="kv-label">${esc(s.label)}</span><span class="kv-value">${esc(item[s.key])}</span></div>`)
        .join('');
}

/** 習得できるキャラの一覧。キャラ詳細へ相互リンクさせる。 */
function learnerList(list) {
    if (!list || !list.length) return '';
    const rows = list.map((l) => {
        const name = l.name
            ? `<a href="${assetUrl('characters/' + encodeURIComponent(l.name) + '/')}">${esc(l.name)}</a>`
            : '';
        return `<li>${name}<span class="muted">${esc(l.condition || '')}</span></li>`;
    }).join('');
    return `<div class="card-block"><h4>習得できるキャラ（${list.length}）</h4><ul class="learners">${rows}</ul></div>`;
}

function renderWeapon(item) {
    const tags = [];
    if (item.kind) tags.push(`<span class="tag">${esc(item.kind)}</span>`);
    if (item.cursed) tags.push('<span class="tag tag-cursed">呪宝</span>');
    if (item.required) tags.push(`<span class="tag tag-weak">${esc(item.required)}</span>`);
    const numbers = statRows(item);

    return `
        <article class="card" data-id="${esc(item.name)}">
            <div class="card-content">
                <header class="card-head">
                    <h3 class="card-name">${esc(item.name)}</h3>
                    <div class="taglist">${tags.join('')}</div>
                </header>
                ${numbers ? `<div class="card-block"><h4>数値</h4><div class="kvs">${numbers}</div></div>` : ''}
                ${item.effect ? `<p class="effect">${esc(item.effect)}</p>` : ''}
                ${item.price ? `<div class="card-block"><h4>買値</h4><p class="effect">${esc(item.price)}</p></div>` : ''}
                ${item.shop ? `<div class="card-block"><h4>ショップ</h4><p class="muted">${esc(item.shop).replace(/\n/g, '<br>')}</p></div>` : ''}
            </div>
        </article>`;
}

function renderArt(item) {
    const tags = [];
    if (item.skill) tags.push(`<span class="tag">${esc(item.skill)}</span>`);
    if (item.special) tags.push('<span class="tag tag-cursed">特殊効果</span>');
    const numbers = statRows(item);

    return `
        <article class="card" data-id="${esc(item.name)}">
            <div class="card-content">
                <header class="card-head">
                    <h3 class="card-name">${esc(item.name)}</h3>
                    <div class="taglist">${tags.join('')}</div>
                </header>
                ${numbers ? `<div class="card-block"><h4>数値</h4><div class="kvs">${numbers}</div></div>` : ''}
                ${item.effect ? `<p class="effect">${esc(item.effect)}</p>` : ''}
                ${item.requires ? `<div class="card-block"><h4>必要装備</h4><p class="muted">${esc(item.requires)}</p></div>` : ''}
                ${learnerList(item.learnable)}
            </div>
        </article>`;
}

function renderMagic(item) {
    const tags = [];
    if (item.element) tags.push(`<span class="tag">${esc(item.element)}</span>`);
    if (item.kind) tags.push(`<span class="tag tag-class">${esc(item.kind)}</span>`);
    const numbers = statRows(item);

    return `
        <article class="card" data-id="${esc(item.name)}">
            <div class="card-content">
                <header class="card-head">
                    <h3 class="card-name">${esc(item.name)}</h3>
                    <div class="taglist">${tags.join('')}</div>
                </header>
                ${numbers ? `<div class="card-block"><h4>数値</h4><div class="kvs">${numbers}</div></div>` : ''}
                ${item.effect ? `<p class="effect">${esc(item.effect)}</p>` : ''}
                ${learnerList(item.learnable)}
            </div>
        </article>`;
}

const RENDERERS = {
    characters: renderCharacter,
    classes: renderClass,
    skills: renderSkill,
    items: renderItem,
    gear: renderGear,
    weapons: renderWeapon,
    arts: renderArt,
    magic: renderMagic
};

function renderList() {
    renderListInner();
    syncUrl();
}

function renderListInner() {
    const container = listElement(state.type);
    if (!container) return;

    const isCompare = state.type === 'characters' && state.view === 'compare';
    // the comparison ignores the search and the jump strip: it is a fixed set
    const filtered = isCompare
        ? state.data
        : state.data.filter(matchesQuery).filter(matchesInitial).filter(matchesFaction);
    const isTable = state.type === 'characters' && state.view === 'table';
    const isNameTable = state.type === 'characters' && state.view === 'names';
    const list = isTable
        ? sortByRoute(filtered, state.tableRoute, state.tableOrder)
        : sortData(filtered, state.sort);

    const tableControls = document.getElementById('table-controls');
    if (tableControls) tableControls.hidden = !isTable;

    if (!list.length) {
        container.classList.remove('as-table');
        container.innerHTML = emptyState(`${get(state.type).label}が見つかりません`);
        return;
    }

    if (isCompare) {
        container.classList.add('as-table');
        container.innerHTML = renderCompare();
    } else if (isTable) {
        container.classList.add('as-table');
        container.innerHTML = renderRecruitTable(list);
    } else if (isNameTable) {
        container.classList.add('as-table');
        container.innerHTML = renderNameGrowthTable(list);
    } else if (state.view === 'matrix') {
        container.classList.add('as-table');
        container.innerHTML = renderAffinityMatrix(list);
    } else if (state.view === 'schedule') {
        container.classList.add('as-table');
        container.innerHTML = renderRecruitSchedule(state.data);
    } else if (state.view === 'factions') {
        container.classList.add('as-table');
        container.innerHTML = renderFactionSections(list);
    } else {
        container.classList.remove('as-table');
        const render = RENDERERS[state.type] || renderItem;
        // the skills renderer links each holder back to their character page, so
        // it needs the character list; the others just ignore the extra argument
        container.innerHTML = list.map((item) => render(item, state.characters)).join('');
    }

    const counter = document.getElementById('result-count');
    if (counter) counter.textContent = `${list.length} / ${state.data.length} 件`;
    // the copy button only makes sense while a table is on screen
    const copyButton = document.getElementById('copy-table');
    if (copyButton) copyButton.hidden = !document.querySelector('#characters-list table');
    const jump = document.getElementById('jump');
    if (jump) jump.hidden = isCompare;
    if (!isCompare) renderJump();
    // the comparison is a fixed set, so the filters that would narrow the list
    // are hidden rather than left visible doing nothing
    const search = document.getElementById('search');
    if (search) search.hidden = isCompare;
    const sortControl = document.getElementById('sort-control');
    if (sortControl) sortControl.hidden = isCompare;
    const factionControl = document.getElementById('faction-control');
    if (factionControl) factionControl.hidden = isCompare;
    renderCompareTray();
}

function sortData(list, mode) {
    const byName = (a, b) => a.name.localeCompare(b.name, 'ja');
    const copy = list.slice();
    switch (mode) {
        case 'name':      return copy.sort(byName);
        case 'name-desc': return copy.sort((a, b) => byName(b, a));
        case 'total':     return copy.sort((a, b) => statTotal(b) - statTotal(a) || byName(a, b));
        case 'total-asc': return copy.sort((a, b) => statTotal(a) - statTotal(b) || byName(a, b));
        case 'movement':  return copy.sort((a, b) => (b.movement || 0) - (a.movement || 0));
        case 'tier':      return copy.sort((a, b) => tierIndex(a.tier) - tierIndex(b.tier) || byName(a, b));
        case 'type':      return copy.sort((a, b) => String(a.type || '').localeCompare(String(b.type || ''), 'ja') || byName(a, b));
        case 'kind':      return copy.sort((a, b) => String(a.kind || '').localeCompare(String(b.kind || ''), 'ja') || byName(a, b));
        case 'skill':     return copy.sort((a, b) => String(a.skill || '').localeCompare(String(b.skill || ''), 'ja') || byName(a, b));
        case 'element':   return copy.sort((a, b) => String(a.element || '').localeCompare(String(b.element || ''), 'ja') || byName(a, b));
        case 'curse':     return copy.sort((a, b) => (b.cursed ? 1 : 0) - (a.cursed ? 1 : 0) || byName(a, b));
        default:
            // 'hp', 'str', ... sort high-to-low; the '-asc' variants (used by the
            // growth table headers) sort the other way. Ties fall back to the name.
            if (mode.endsWith('-asc') && STAT_KEYS.has(mode.slice(0, -4))) {
                const key = mode.slice(0, -4);
                return copy.sort((a, b) => statOf(a, key) - statOf(b, key) || byName(a, b));
            }
            if (COMBAT_STAT_KEYS.has(mode)) {
                return copy.sort((a, b) => combatStat(b, mode) - combatStat(a, mode) || byName(a, b));
            }
            if (mode.endsWith('-asc') && COMBAT_STAT_KEYS.has(mode.slice(0, -4))) {
                const key = mode.slice(0, -4);
                return copy.sort((a, b) => combatStat(a, key) - combatStat(b, key) || byName(a, b));
            }
            if (STAT_KEYS.has(mode)) {
                return copy.sort((a, b) => statOf(b, mode) - statOf(a, mode) || byName(a, b));
            }
            return copy;
    }
}

/**
 * One numeric value from a weapon / art / magic record. The source stores some
 * values as text ("+12") and some as a range ("1-2"), so anything that is not a
 * plain number is read as the low end of the range and treated as 0 otherwise.
 */
function combatStat(item, key) {
    const raw = item ? item[key] : null;
    if (typeof raw === 'number') return raw;
    if (raw === null || raw === undefined) return 0;
    const text = String(raw).trim();
    const first = text.split('-')[0];
    const n = Number(first);
    return Number.isFinite(n) ? n : 0;
}

/** effective value of one stat: character growth plus class growth bonus.
 *  Equipment keeps its numbers under `stats`, so read from there first. */
function statOf(item, key) {
    const gear = (item && item.stats) || null;
    if (gear && typeof gear[key] === 'number') return gear[key];
    return ((item.growth_rates || {})[key] || 0) + ((item.growth_bonus || {})[key] || 0);
}

function statTotal(item) {
    return STATS.reduce((sum, s) => sum + statOf(item, s.key), 0);
}

/** support / fame level of a unit on one route, or null when it does not apply */
function routeLevels(item, routeId) {
    const entry = (item.recruit || {})[routeId];
    if (!entry) return null;
    const hasSupport = typeof entry.support_level === 'number';
    const hasFame = typeof entry.fame_level === 'number';
    return hasSupport || hasFame ? entry : null;
}

/**
 * Sort the recruit table by the support / fame numbers of one route.
 * order: 'name' | 'fame' | 'support' | 'both' (fame first, then support).
 * Units that cannot be recruited on that route are kept but pushed to the end.
 */
function sortByRoute(list, routeId, order) {
    const byName = (a, b) => a.name.localeCompare(b.name, 'ja');
    if (order === 'name') return list.slice().sort(byName);

    return list.slice().sort((a, b) => {
        const ea = routeLevels(a, routeId);
        const eb = routeLevels(b, routeId);
        if (!ea && !eb) return byName(a, b);
        if (!ea) return 1;
        if (!eb) return -1;

        // ascending: the comparator must return a - b so the smallest comes first
        let diff = 0;
        if (order === 'fame' || order === 'both') {
            diff = (ea.fame_level ?? Number.MAX_SAFE_INTEGER) - (eb.fame_level ?? Number.MAX_SAFE_INTEGER);
        }
        if (!diff && (order === 'support' || order === 'both')) {
            diff = (ea.support_level ?? Number.MAX_SAFE_INTEGER) - (eb.support_level ?? Number.MAX_SAFE_INTEGER);
        }
        return diff || byName(a, b);
    });
}

function tierIndex(tier) {
    const index = TIER_ORDER.indexOf(tier);
    return index === -1 ? TIER_ORDER.length : index;
}


/* ------------------------------------------------- character detail page -- */

const detail = { tier: 'all', order: 'total-desc' };

/** growth rates this character would have in the given class */
function mergedGrowth(character, cls) {
    const base = character.growth_rates || {};
    const bonus = (cls && cls.growth_bonus) || {};
    const growth = {};
    let total = 0;
    STATS.forEach((s) => {
        const value = (base[s.key] || 0) + (bonus[s.key] || 0);
        growth[s.key] = value;
        total += value;
    });
    growth.total = total;
    return growth;
}

function classGrowthRows(character, classes) {
    const base = character.growth_rates || {};
    const rows = classes
        // a personal skill or the class' own gender rule can rule this pairing out
        .filter((cls) => !classUnavailable(character, cls))
        .map((cls) => {
            const growth = mergedGrowth(character, cls);
            return { cls, growth, diff: growth.total - (base.total || 0) };
        });

    const filtered = detail.tier === 'all' ? rows : rows.filter((r) => r.cls.tier === detail.tier);
    const byName = (a, b) => a.cls.name.localeCompare(b.cls.name, 'ja');
    filtered.sort((a, b) => {
        if (detail.order === 'name') return byName(a, b);
        if (detail.order === 'total-asc') return a.growth.total - b.growth.total || byName(a, b);
        return b.growth.total - a.growth.total || byName(a, b);
    });
    return filtered;
}

function classGrowthTable(character, classes) {
    const base = character.growth_rates || {};
    const rows = classGrowthRows(character, classes);
    if (!rows.length) return '<p class="muted">該当する兵種がありません</p>';

    const best = rows.reduce((acc, r) => Math.max(acc, r.growth.total), Number.NEGATIVE_INFINITY);

    // best value per stat across the rows actually shown, so the highlight
    // follows the tier filter instead of the whole table
    const top = {};
    STATS.forEach((s) => {
        top[s.key] = rows.reduce((m, r) => Math.max(m, r.growth[s.key]), Number.NEGATIVE_INFINITY);
    });

    return `
        <div class="tablewrap">
            <table class="classtable">
                <thead>
                    <tr>
                        <th class="sticky">兵種</th>
                        <th>階級</th>
                        ${STATS.map((s) => `<th class="num">${esc(s.label)}</th>`).join('')}
                        <th class="num">合計</th>
                        <th class="num">差</th>
                    </tr>
                </thead>
                <tbody>
                ${rows.map((r) => `
                    <tr${r.growth.total === best ? ' class="is-best"' : ''}>
                        <th class="sticky"><a href="${esc(assetUrl('classes/' + encodeURIComponent(r.cls.id) + '/'))}">${esc(r.cls.name)}</a></th>
                        <td class="muted">${esc(r.cls.tier || '')}</td>
                        ${STATS.map((s) => {
                            const value = r.growth[s.key];
                            const origin = base[s.key] || 0;
                            const d = value - origin;
                            const cls = d > 0 ? 'up' : (d < 0 ? 'down' : '');
                            // show the move from the bare value, and mark the best
                            const delta = d === 0 ? '' : `<span class="delta">${d > 0 ? '+' : ''}${esc(d)}</span>`;
                            const isTop = value === top[s.key] ? ' is-top' : '';
                            return `<td class="num ${cls}${isTop}">${esc(value)}${delta}</td>`;
                        }).join('')}
                        <td class="num"><strong>${esc(r.growth.total)}</strong></td>
                        <td class="num ${r.diff > 0 ? 'up' : (r.diff < 0 ? 'down' : '')}">${r.diff > 0 ? '+' : ''}${esc(r.diff)}</td>
                    </tr>`).join('')}
                </tbody>
            </table>
        </div>`;
}


/* --------------------------------------- recommendations (both sides) -- */

/** how far a 選択技能 / 主要技能 goes, from "馬術 E+" -> 1 up to "剣術 S" -> 6 */
const SKILL_RANK = { 'E+': 1, D: 2, C: 3, B: 4, A: 5, S: 6 };

/** splits "槍術 C" entries into a skill -> grade lookup */
function skillGrades(entries) {
    const grades = new Map();
    (entries || []).forEach((entry) => {
        const parts = String(entry).trim().split(/\s+/);
        if (parts.length < 2) return;
        grades.set(parts.slice(0, -1).join(' '), parts[parts.length - 1].toUpperCase());
    });
    return grades;
}

/** a class' 選択技能 (what it can raise) and 主要技能 (what it demands) */
function classSkills(cls) {
    return {
        choices: skillGrades(cls.skill_caps),
        main: skillGrades(cls.required_skills)
    };
}

/** every grade of a lookup as plain "槍術 C" strings */
function skillGradeList(grades) {
    const out = [];
    grades.forEach((g, s) => out.push(`${s} ${g}`));
    return out;
}

/**
 * このキャラクターになれない兵種か。
 *
 * 3つの理由がある。1つめは兵種固定: アウロラ / ジュラ / スミルノス /
 * タホウニア / クラプカは兵種変更ができないので、加入時の兵種以外は
 * すべて対象外（class_fixed）。2つめは移動タイプ: ゴライアスの
 * 「重量級の戦士」とオルヘルの「堅牢堅固」は「騎兵、飛行の兵種に
 * なれない」。move_type は "騎兵・重装" のように複合値になりうるので、
 * 部分一致で判定する。3つめは性別: 天翼兵・聖天翼兵は男子になれない。
 */
function classUnavailable(character, cls) {
    if (character && character.class_fixed) {
        const startClass = character.start && character.start.class;
        if (!cls || (cls.name !== startClass && cls.id !== startClass)) return true;
    }
    const genders = [].concat((cls && cls.excluded_genders) || []);
    // 性別が未設定（救世主など）はどちらにも該当しないため、両方とも対象とする
    if (genders.length && genders.includes(character && character.gender)) return true;
    const blocked = [].concat((character && character.blocked_move_types) || []);
    if (!blocked.length) return false;
    const type = String((cls && cls.move_type) || '');
    return blocked.some((t) => type.includes(t));
}

/**
 * このキャラクターがなれない兵種の注記。3種類ある。
 * 1つめは兵種固定（class_fixed）: 加入時の兵種から変更できず、各種施設も
 * 利用できない。神位3名はレベルも固定（level_fixed）。
 * 2つめは移動タイプ（個人スキルの効果）: ゴライアス / オルヘル
 * 3つめは性別（兵種側の制約）: 男子は天翼兵・聖天翼兵になれない
 * classes を渡すと性別で閉ざされている兵種名を列挙できる。
 */
function blockedNote(character, classes) {
    if (character && character.class_fixed) {
        const startClass = (character.start && character.start.class) || '';
        const bits = [`<strong>${esc(startClass)}</strong> に兵種が固定されており、兵種変更` +
            `${character.facility_unavailable ? 'と各種施設の利用' : ''}ができません`];
        if (character.level_fixed) bits.push('レベルも固定です');
        bits.push('おすすめ兵種・この兵種になった場合の成長率は、この固定兵種のみを表示しています');
        return `<p class="blocked-note">${bits.join('。')}。</p>`;
    }
    const parts = [];
    const blocked = [].concat((character && character.blocked_move_types) || []);
    if (blocked.length) {
        const list = blocked.map((t) => esc(t)).join('・');
        parts.push(`個人スキルの効果により、<strong>${list}</strong> の移動タイプを持つ兵種にはなれません`);
    }
    if (character && character.gender) {
        const names = (classes || [])
            .filter((c) => [].concat(c.excluded_genders || []).includes(character.gender))
            .map((c) => c.name);
        if (names.length) parts.push(`<strong>${names.map((n) => esc(n)).join('・')}</strong> にはなれません`);
    }
    if (!parts.length) return '';
    return `<p class="blocked-note">${parts.join('。')}（おすすめ兵種・この兵種になった場合の成長率から除外しています）。</p>`;
}

/**
 * Scores one character against one class, or null when they do not match.
 * Both the character page and the class page go through this, so the two
 * directions cannot drift apart.
 */
function matchClass(character, cls) {
    // the generator can emit a bare string instead of a one-item list
    const forte = [].concat((character && character.forte_skills) || []);
    if (!forte.length) return null;
    // a personal skill or the class' own gender rule can rule this pairing out
    if (classUnavailable(character, cls)) return null;

    const { choices, main } = classSkills(cls);
    // 主要技能 and 選択技能 both count as a match. The 選択技能 are
    // alternatives, not a checklist: 騎甲駝兵 (槍術 C / 斧術 C) fits a 槍術
    // character and an 斧術 character equally. Both sets sit inside
    // 使用可能技能 for every class, so anything else the class can use is shown
    // but does not on its own make a recommendation.
    const primary = new Set([...choices.keys(), ...main.keys()]);
    const usable = new Set([].concat(cls.usable_skills || []));
    const tagged = forte
        .map((skill, rank) => ({ skill, rank }))
        .filter((hit) => primary.has(hit.skill));
    if (!tagged.length) return null;
    // the remaining fortes the class can use - listed, but not a match on their
    // own. アレキサンドラ's 剣術 on 飛駝兵 (馬術 E+ / 槍術 D / 斧術 D) is one.
    const alsoUsable = forte
        .map((skill, rank) => ({ skill, rank }))
        .filter((hit) => !primary.has(hit.skill) && usable.has(hit.skill));

    const rates = character.growth_rates || {};
    const linked = tagged.concat(alsoUsable);
    const weak = [].concat(character.weak_skills || [])
        .filter((skill) => primary.has(skill));
    return {
        character,
        cls,
        hits: tagged,
        linked,
        alsoUsable,
        choices,
        main,
        // the skill set the character brings, for highlighting the class' lists
        forteSkills: new Set(linked.map((hit) => hit.skill)),
        // does the character also cover the 主要技能 the class demands?
        mainHit: main.size > 0 && tagged.some((hit) => main.has(hit.skill)),
        // 苦手 the class pushes onto the character. 主要技能 is unavoidable, so
        // it hurts far more than a 苦手 that is only one of several 選択技能
        // the player can simply not pick - see byRecommendation.
        weakSkills: new Set(weak),
        weakMain: new Set(weak.filter((skill) => main.has(skill))),
        weakChoice: new Set(weak.filter((skill) => !main.has(skill))),
        grade: tagged.reduce((best, hit) => Math.max(best, SKILL_RANK[choices.get(hit.skill)] || 0), 0),
        bonus: bonusTotal(cls),
        growth: rates.total === undefined ? null : rates.total
    };
}

/**
 * Ranks a match against another.
 *
 * The order is deliberately lexicographic rather than a weighted sum: a single
 * score would let "covers 得意2 and 得意3" outscore "covers 得意1", which is
 * the opposite of what the pages promise. So the highest forte a class covers
 * decides first, and only then do the softer signals break the tie. bonus is
 * constant across one class (class pages) and growth across one character
 * (character pages), so each only breaks ties where it can.
 *
 * A 苦手 in the 主要技能 outranks everything else. Unlike a 選択技能, it cannot
 * be dodged: ハイエピタフ demands 黒魔術 D, and アレキサンドラ (黒魔術 is her
 * 苦手) has to train it however the match came about. A 苦手 that is only one
 * of several 選択技能 is a different matter - ドラゴンマスター offers 斧術 A /
 * 槍術 A, so she can take 槍術 and never touch the 斧術. That one only breaks
 * ties, which is why the "avoid 苦手" note sits below the forte signals rather
 * than above them.
 */
function byRecommendation(a, b) {
    // forced to train a skill the character is bad at: the weakest pick
    if (a.weakMain.size !== b.weakMain.size) return a.weakMain.size - b.weakMain.size;
    if (a.hits[0].rank !== b.hits[0].rank) return a.hits[0].rank - b.hits[0].rank;
    if (a.hits.length !== b.hits.length) return b.hits.length - a.hits.length;
    // avoidable 苦手: only worth avoiding once the forte signals are level
    if (a.weakChoice.size !== b.weakChoice.size) return a.weakChoice.size - b.weakChoice.size;
    // a class that can push the matched forte further is the stronger fit
    if (a.grade !== b.grade) return b.grade - a.grade;
    if (a.mainHit !== b.mainHit) return a.mainHit ? -1 : 1;
    if (a.bonus !== b.bonus) return b.bonus - a.bonus;
    if (a.growth !== b.growth) return b.growth - a.growth;
    return a.cls.name.localeCompare(b.cls.name, 'ja');
}

/** every class whose 選択技能 covers one of the character's forte skills */
function recommendedClasses(character, classes) {
    return classes.map((cls) => matchClass(character, cls)).filter(Boolean).sort(byRecommendation);
}

/** the same match read from the class side: which characters suit this class */
function recommendedCharacters(cls, characters) {
    return characters.map((c) => matchClass(c, cls)).filter(Boolean).sort(byRecommendation);
}

/**
 * 合計が最大と等しい行が何行あるか。同じ値を持つ兵種が複数あるため、
 * 色だけが2行ぶん違うと「なぜこの2つだけ？」となるので、説明文に使う。
 */
function maxTotalRows(rows, key, field) {
    if (!rows.length) return 0;
    let best = Number.NEGATIVE_INFINITY;
    rows.forEach((r) => {
        const v = r[key] && r[key][field] !== undefined ? r[key][field] : Number.NEGATIVE_INFINITY;
        if (v > best) best = v;
    });
    return rows.filter((r) => r[key] && r[key][field] === best).length;
}

/**
 * 合計が最大の行が複数あるときの説明文。ザ・カラミティとジ・アプサラスは
 * ボーナス合計が同じなので、どのキャラクター詳細でも同値1位が2行並ぶ。
 */
function bestTotalNote(count, unit) {
    if (count > 1) return `合計が最大の${unit}が${count}つあるため、それらは同じ色になります。`;
    return `合計が最大の${unit}を強調しています。`;
}

/** 0 = show every match in the tier, otherwise the top N */
const REC_LIMIT_OPTIONS = [1, 3, 5, 0];
const recommend = { limit: 3 };
/** class pages list characters, which are far more numerous than tiers */
const REC_CHAR_LIMIT_OPTIONS = [5, 10, 20, 0];
const recommendClass = { limit: 10 };

/** the picks for each tier, in TIER_ORDER, with at most `limit` of them */
function recommendedGroups(character, classes) {
    const ranked = recommendedClasses(character, classes);
    if (!ranked.length) return [];

    const tiers = TIER_ORDER.slice();
    // never drop a tier the data grew since TIER_ORDER was written
    ranked.forEach((r) => {
        if (r.cls.tier && tiers.indexOf(r.cls.tier) === -1) tiers.push(r.cls.tier);
    });

    return tiers.map((tier) => {
        const all = ranked.filter((r) => r.cls.tier === tier);
        if (!all.length) return null;
        const items = recommend.limit ? all.slice(0, recommend.limit) : all;
        return { tier, total: all.length, items };
    }).filter(Boolean);
}

/**
 * 一致した得意: every forte the class can work with, numbered by the
 * character's own priority. They are all highlighted - the class can raise
 * some of them (主要技能 / 選択技能) and merely use the rest, but either way
 * they are what the character brings to the class.
 */
function recForteTags(entry) {
    if (!entry.linked.length) return '<span class="muted">—</span>';
    return `<div class="taglist">${entry.linked.map((hit) =>
        `<span class="tag tag-forte">得意${esc(hit.rank + 1)} ${esc(hit.skill)}</span>`).join('')}</div>`;
}

/**
 * A class' 主要技能 / 選択技能 list. Green where it matches a forte of the
 * character, red where it forces a skill the character is 苦手 at, plain
 * otherwise. 得意 and 苦手 never overlap in the data, so the two never clash.
 */
function recSkillTags(grades, entry) {
    if (!grades.size) return '<span class="muted">—</span>';
    const tags = [];
    grades.forEach((grade, skill) => {
        let cls = 'tag';
        if (entry.forteSkills.has(skill)) cls += ' tag-forte';
        else if (entry.weakSkills.has(skill)) cls += ' tag-weak';
        tags.push(`<span class="${cls}">${esc(skill)} ${esc(grade)}</span>`);
    });
    return `<div class="taglist">${tags.join('')}</div>`;
}

/**
 * The 苦手 skills this class pushes onto the character. A 主要技能 苦手 is
 * unavoidable, so it is called out as such; a 選択技能 one is only avoidable,
 * and the player can already see which list it came from.
 */
function recWeakNote(entry) {
    if (!entry.weakSkills.size) return '';
    const must = [...entry.weakMain];
    const choice = [...entry.weakChoice];
    if (must.length && choice.length) {
        return `<p class="muted">苦手も含む: ${esc(must.join(' / '))}（主要技能・避けられない） / ${esc(choice.join(' / '))}（選択技能）</p>`;
    }
    const only = must.length ? must : choice;
    const label = must.length ? '（主要技能・避けられない）' : '（選択技能）';
    return `<p class="muted">苦手も含む: ${esc(only.join(' / '))}${label}</p>`;
}

function recommendTable(character, classes) {
    const groups = recommendedGroups(character, classes);
    if (!groups.length) {
        return '<p class="muted">得意技能と重なる兵種がありません</p>';
    }

    return `
        <div class="tablewrap">
            <table class="classtable recotable">
                <thead>
                    <tr>
                        <th class="sticky">兵種</th>
                        <th>一致した得意</th>
                        <th>主要技能</th>
                        <th>選択技能</th>
                        <th class="num">成長ボーナス</th>
                    </tr>
                </thead>
                ${groups.map((g) => `
                <tbody>
                    <tr class="rec-tier">
                        <th class="sticky" colspan="5">${esc(g.tier)}<span class="muted">${esc(g.total)}件中 ${esc(g.items.length)}件を表示</span></th>
                    </tr>
                    ${g.items.map((r) => `
                    <tr>
                        <th class="sticky"><a href="${esc(assetUrl('classes/' + encodeURIComponent(r.cls.id) + '/'))}">${esc(r.cls.name)}</a></th>
                        <td>
                            ${recForteTags(r)}
                            ${recWeakNote(r)}
                        </td>
                        <td>${recSkillTags(r.main, r)}</td>
                        <td>${recSkillTags(r.choices, r)}</td>
                        <td class="num">${r.bonus > 0 ? '+' : ''}${esc(r.bonus)}</td>
                    </tr>`).join('')}
                </tbody>`).join('')}
            </table>
        </div>`;
}

/**
 * The class-side mirror of recommendTable: the same matches, listed as
 * characters. 主要技能 / 選択技能 belong to the class, so they go in the
 * summary above the table rather than repeating on every row.
 */
function recommendCharacterTable(cls, characters) {
    const ranked = recommendedCharacters(cls, characters);
    if (!ranked.length) {
        return '<p class="muted">選択技能が一致するキャラクターがありません</p>';
    }
    const items = recommendClass.limit ? ranked.slice(0, recommendClass.limit) : ranked;

    return `
        <div class="tablewrap">
            <table class="classtable recotable">
                <thead>
                    <tr>
                        <th class="sticky">キャラクター</th>
                        <th>一致した得意</th>
                        <th class="num">素の合計</th>
                        <th class="num">この兵種</th>
                    </tr>
                </thead>
                <tbody>
                    ${items.map((r) => `
                    <tr>
                        <th class="sticky">${characterAvatar(r.character)}<a href="${esc(assetUrl('characters/' + encodeURIComponent(r.character.id) + '/'))}">${esc(r.character.name)}</a></th>
                        <td>
                            ${recForteTags(r)}
                            ${r.mainHit ? '<p class="muted">主要技能も得意</p>' : ''}
                            ${recWeakNote(r)}
                        </td>
                        <td class="num">${esc(r.growth)}</td>
                        <td class="num"><strong>${esc(r.growth + r.bonus)}</strong></td>
                    </tr>`).join('')}
                </tbody>
            </table>
        </div>`;
}

/* ------------------------------------------------- learnable arts and magic -- */

/**
 * 1人のキャラが習得できる戦技・魔法を、元データごと抜き出す。
 * learnable は「キャラ名 + 条件」の並びで、キャラ名と一致しない行
 * （ヴァルキュリウムのような兵種の名）も混じるので、照合できない行は捨てる。
 */
function learnableOf(list, characterName) {
    return (list || [])
        .filter((entry) => Array.isArray(entry.learnable))
        .map((entry) => {
            const hit = entry.learnable.find((l) => l.name === characterName);
            return hit ? { entry, condition: hit.condition || '' } : null;
        })
        .filter(Boolean);
}

/**
 * 習得条件の並び順。系統を 黒魔術 → 白魔術 → 剣術 → 槍術 → 斧術 → 弓術 →
 * 格闘術 → 指揮術 → 重装術 → マスター の順に並べ、その中で初期 → E → D →
 * C → B → A → S。「+」はそのLvの直後に置く。
 * 末尾に数字だけを書いた記載（Lv48 など）は表の最後に回す。
 * tools\build-from-gamewith.ps1 が magic_ranks を出力するときの順序と揃える。
 */
const RANK_SYSTEMS = [
    '黒魔術', '白魔術',
    '剣術', '槍術', '斧術', '弓術',
    '格闘術', '指揮術', '重装術', '重装', '歩兵', '飛行', '馬', 'マスター',
];
const RANK_GRADES = ['初期', 'E', 'D', 'C', 'B', 'A', 'S'];

function rankIndex(condition) {
    const text = String(condition || '');
    // 末尾に数字だけを書いた記載（Lv48 など）はどの系統にも属さないので最後に回す
    const sys = RANK_SYSTEMS.find((s) => text.startsWith(s));
    if (!sys) return RANK_SYSTEMS.length * (RANK_GRADES.length + 1) + 1;
    const grade = RANK_GRADES.indexOf(text.slice(sys.length).replace('+', ''));
    if (grade === -1) return RANK_SYSTEMS.length * (RANK_GRADES.length + 1) + 1;
    const base = RANK_SYSTEMS.indexOf(sys) * (RANK_GRADES.length + 1) + grade;
    // "+" はそのLv以上で習得なので、同じ系統の次の等級の手前に置く
    return text.endsWith('+') ? base + 0.5 : base;
}

/** 習得できる技・魔法の一覧。条件ごとにまとめ、詳細ページへリンクする。 */
function learnablePanel(character, arts, magic, classSkills) {
    const sections = [];

    const artRows = learnableOf(arts, character.name)
        .sort((a, b) => rankIndex(a.condition) - rankIndex(b.condition) || a.entry.name.localeCompare(b.entry.name, 'ja'));
    if (artRows.length) {
        const items = artRows.map((r) => `<li><a href="${assetUrl('arts/?q=' + encodeURIComponent(r.entry.name))}">${esc(r.entry.name)}</a><span class="muted">${esc(r.entry.skill || '')}</span><span class="rank">${esc(r.condition)}</span></li>`).join('');

        sections.push(`<h3>戦技（${artRows.length}）</h3><ul class="learnable">${items}</ul>`);
    }

    const magicRows = learnableOf(magic, character.name)
        .sort((a, b) => rankIndex(a.condition) - rankIndex(b.condition) || a.entry.name.localeCompare(b.entry.name, 'ja'));
    if (magicRows.length) {
        const items = magicRows.map((r) => `<li><a href="${assetUrl('magic/?q=' + encodeURIComponent(r.entry.name))}">${esc(r.entry.name)}</a><span class="muted">${esc(r.entry.element || '')}</span><span class="rank">${esc(r.condition)}</span></li>`).join('');

        sections.push(`<h3>魔法（${magicRows.length}）</h3><ul class="learnable">${items}</ul>`);
    }

    const classSkillRows = learnableOf(classSkills || [], character.name)
        .sort((a, b) => rankIndex(a.condition) - rankIndex(b.condition) || a.entry.name.localeCompare(b.entry.name, 'ja'));
    if (classSkillRows.length) {
        const items = classSkillRows.map((r) => `<li><a href="${assetUrl('skills/?q=' + encodeURIComponent(r.entry.name))}">${esc(r.entry.name)}</a><span class="muted">${esc(r.entry.skill || '')}</span><span class="rank">${esc(r.condition)}</span></li>`).join('');

        sections.push(`<h3>クラススキル（${classSkillRows.length}）</h3><ul class="learnable">${items}</ul>`);
    }

    return `
        <section class="panel">
            ${sections.join('')}
            <p class="muted">条件は習得に必要な技能Lv。兵種の名で書かれた項目は特定のキャラではないため、この欄には出していません。</p>
        </section>`;
}

function renderCharacterDetail(character, classes, container, extra) {
    const growth = character.growth_rates || {};
    const arts = (extra && extra.arts) || [];
    const magic = (extra && extra.magic) || [];
    const classSkills = (extra && extra.classSkills) || [];

    const badges = [];
    if (character.gender) badges.push(`<span class="tag">${esc(character.gender)}</span>`);
    if (character.faction) badges.push(`<span class="tag tag-faction">${esc(character.faction)}</span>`);
    if (character.blaze_type) badges.push(`<span class="tag tag-blaze">${esc(character.blaze_type)}</span>`);
    if (character.blaze_skill) badges.push(`<span class="tag tag-blaze">${esc(character.blaze_skill)}</span>`);
    if (character.blaze_arts) badges.push(`<span class="tag tag-blaze">${esc(character.blaze_arts)}</span>`);
    if (character.class_fixed) badges.push('<span class="tag">兵種固定</span>');
    if (character.level_fixed) badges.push('<span class="tag">レベル固定</span>');
    if (character.facility_unavailable) badges.push('<span class="tag">施設利用不可</span>');

    // values already carry their own markup here, hence rows(own, true)
    const own = [];
    if (character.personal_skill) {
        own.push(['個人スキル', `${skillRefLink(character.personal_skill.name)}${character.personal_skill.effect ? `<br><span class="muted">${esc(character.personal_skill.effect)}</span>` : ''}`]);
    }
    (character.blood_seals || []).forEach((seal) => {
        own.push(['血印', `${skillRefLink(seal.name)}${seal.effect ? `<br><span class="muted">${esc(seal.effect)}</span>` : ''}`]);
    });
    if (character.favorites) own.push(['好きなもの', esc(character.favorites)]);
    if (character.faction) own.push(['所属・勢力', esc(character.faction)]);

    const recruit = character.recruit || {};
    const recruitRows = ROUTES.filter((r) => recruit[r.id]).map((r) => {
        const e = recruit[r.id];
        const other = [e.part, e.stage, e.place, e.condition, e.note].filter(Boolean).join(' / ');
        return `<tr>
            <td>${esc(r.label)}</td>
            <td>${esc(e.method || '')}</td>
            <td class="num">${e.fame_level === undefined ? '' : esc(e.fame_level)}</td>
            <td class="num">${e.support_level === undefined ? '' : esc(e.support_level)}</td>
            <td>${negotiationCell(e)}</td>
            <td class="muted">${esc(other)}</td>
        </tr>`;
    }).join('');

    const tierOptions = TIER_ORDER.map((tier) =>
        `<option value="${esc(tier)}"${tier === detail.tier ? ' selected' : ''}>${esc(tier)}</option>`).join('');

    container.innerHTML = `
        <div class="detail">
            <header class="detail-head">
                <div class="detail-id">
                    ${characterFigure(character, 'detail-portrait')}
                    <div>
                        <h2 class="detail-name">${esc(character.name)}</h2>
                        <div class="taglist">${badges.join('')}</div>
                    </div>
                </div>
                <a class="backlink" href="../">← キャラクター一覧</a>
            </header>

            ${character.start && !character.level_fixed ? `<p class="page-note"><a href="${esc(assetUrl('growth/?char=' + encodeURIComponent(character.id)))}">🌱 成長確認ツールでこのキャラを判定する</a></p>` : ''}
            ${character.level_fixed ? '<p class="page-note">レベル固定のため、成長確認ツールの対象外です。</p>' : ''}

            <section class="panel">
                <h3>成長率 <span class="muted">合計 ${esc(growth.total)}</span></h3>
                ${growthGrid(growth, state.scale)}
            </section>

            ${own.length ? `<section class="panel"><h3>固有</h3>${rows(own, true)}</section>` : ''}

            ${(character.forte_skills || character.weak_skills) ? `
            <section class="panel">
                <h3>技能</h3>
                ${character.forte_skills ? `<p class="skillline"><span class="skill-tag">得意</span>${tagList(character.forte_skills)}</p>` : ''}
                ${character.weak_skills ? `<p class="skillline"><span class="skill-tag weak">苦手</span>${tagList(character.weak_skills)}</p>` : ''}
            </section>` : ''}

            ${learnablePanel(character, arts, magic, classSkills)}

            ${recruitRows ? `
            <section class="panel">
                <h3>加入条件</h3>
                <table class="mini">
                    <thead><tr><th>ルート</th><th>方式</th><th>支援</th><th>名声</th><th>交渉</th><th>その他</th></tr></thead>
                    <tbody>${recruitRows}</tbody>
                </table>
            </section>` : ''}

            <section class="panel">
                <h3>おすすめ兵種</h3>
                ${blockedNote(character, classes)}
                ${character.class_fixed ? '<p class="muted">兵種変更ができないため、固定兵種だけを表示しています。</p>' : `<p class="muted">このキャラクターの得意技能を各兵種の主要技能・選択技能と突き合わせたものです。主要技能か選択技能のどちらかに一致していればおすすめになります（選択技能はどれか1つを満たせばよい）。まず、避けられない<strong>主要技能</strong>が苦手の兵種を最後にし、その中で一致している得意の上位のものほど上位になります（同じ階級の中では、一致した得意の個数 → 選択技能の苦手を含まない → 選択技能の等級が高い → 成長ボーナスが高い の順）。「一致した得意」はこの兵種が使える得意をすべて表示し、主要技能・選択技能の欄で、このキャラクターの得意と重なるものを濃く、苦手なら赤く表示しています。選択技能の苦手は別の選択技能を選べば避けられるため、順位では下位の判定として扱います。</p>`}
                ${character.class_fixed ? '' : `<div class="toolbar-inner">
                    <label class="control">
                        <span>階級ごとの表示</span>
                        <select id="rec-limit">
                            ${REC_LIMIT_OPTIONS.map((n) => `<option value="${n}"${n === recommend.limit ? ' selected' : ''}>${n === 0 ? 'すべて' : `${n}件`}</option>`).join('')}
                        </select>
                    </label>
                </div>`}
                <div id="detail-reco">${recommendTable(character, classes)}</div>
            </section>

            <section class="panel">
                <h3>${character.class_fixed ? '固定兵種での成長率' : 'このキャラクターが各兵種になった場合の成長率'}</h3>
                ${blockedNote(character, classes)}
                <p class="muted">素の成長率に${character.class_fixed ? '固定兵種' : '各兵種'}の成長ボーナスを加えた値です。色付きの数値は素からの増減を示します。${character.class_fixed ? '' : esc(bestTotalNote(maxTotalRows(classGrowthRows(character, classes), 'growth', 'total'), '兵種'))}</p>
                ${character.class_fixed ? '' : `<div class="toolbar-inner">
                    <label class="control">
                        <span>階級</span>
                        <select id="detail-tier">
                            <option value="all"${detail.tier === 'all' ? ' selected' : ''}>すべて</option>
                            ${tierOptions}
                        </select>
                    </label>
                    <label class="control">
                        <span>並び替え</span>
                        <select id="detail-order">
                            <option value="total-desc"${detail.order === 'total-desc' ? ' selected' : ''}>合計が高い順</option>
                            <option value="total-asc"${detail.order === 'total-asc' ? ' selected' : ''}>合計が低い順</option>
                            <option value="name"${detail.order === 'name' ? ' selected' : ''}>名前順</option>
                        </select>
                    </label>
                </div>`}
                <div id="detail-classes">${classGrowthTable(character, classes)}</div>
            </section>
        </div>`;

    const refresh = () => {
        const host = container.querySelector('#detail-classes');
        if (host) host.innerHTML = classGrowthTable(character, classes);
        const reco = container.querySelector('#detail-reco');
        if (reco) reco.innerHTML = recommendTable(character, classes);
    };
    const recSelect = container.querySelector('#rec-limit');
    if (recSelect) {
        recSelect.addEventListener('change', (event) => {
            recommend.limit = Number(event.target.value);
            refresh();
        });
    }
    const tierSelect = container.querySelector('#detail-tier');
    if (tierSelect) {
        tierSelect.addEventListener('change', (event) => {
            detail.tier = event.target.value;
            refresh();
        });
    }
    const orderSelect = container.querySelector('#detail-order');
    if (orderSelect) {
        orderSelect.addEventListener('change', (event) => {
            detail.order = event.target.value;
            refresh();
        });
    }
}

async function loadDetailPage(id) {
    const container = document.getElementById('character-detail');
    if (!container) return;

    try {
        const [characters, classes, arts, magic, classSkills] = await Promise.all([
            fetchJson({ file: 'data/characters.json' }),
            fetchJson({ file: 'data/classes.json' }),
            // the learnable lists are optional: an older cache without them still renders
            fetchJson({ file: 'data/arts.json' }).catch(() => []),
            fetchJson({ file: 'data/magic.json' }).catch(() => []),
            fetchJson({ file: 'data/class_skills.json' }).catch(() => [])
        ]);
        state.scale = rateScale(characters);
        const character = characters.find((c) => c.id === id || c.name === id);
        if (!character) {
            container.innerHTML = emptyState('キャラクターが見つかりません');
            return;
        }
        document.title = `${character.name} - FE万紫千紅 データベース`;
        renderCharacterDetail(character, classes, container, {
            arts: arts || [],
            magic: magic || [],
            classSkills: classSkills || []
        });
    } catch (error) {
        console.error('Failed to load the character detail page', error);
        container.innerHTML = `
            <div class="card empty">
                <div class="card-image">👤</div>
                <div class="card-content">
                    <h3 class="card-name">データを読み込めませんでした</h3>
                    <p class="muted">サーバー経由でアクセスしてください</p>
                </div>
            </div>`;
    }
}

/* ------------------------------------------------------ class detail page -- */

const classDetail = { order: 'total-desc' };

/** characters that can take this class, with the bonus already added in */
function classBenefitRows(cls, characters) {
    const rows = [];
    characters.forEach((c) => {
        if (!c.growth_rates) return;
        // a personal skill or the class' own gender rule can rule this pairing out
        if (classUnavailable(c, cls)) return;
        // only characters with a full set of bare rates can be merged
        let complete = true;
        for (let i = 0; i < STATS.length; i++) {
            if (statValue(c.growth_rates, STATS[i].key) === null) { complete = false; break; }
        }
        if (!complete) return;
        rows.push({ c, merged: mergedGrowth(c, cls) });
    });
    const byName = (a, b) => a.c.name.localeCompare(b.c.name, 'ja');
    rows.sort((a, b) => {
        if (classDetail.order === 'name') return byName(a, b);
        return b.merged.total - a.merged.total || byName(a, b);
    });
    return rows;
}

/** this class's growth bonus, summed. It is the same for every character, so
 *  the per-row "difference" it used to show was a constant column. */
function bonusTotal(cls) {
    const bonus = (cls && cls.growth_bonus) || {};
    return STATS.reduce((sum, s) => sum + (statValue(bonus, s.key) || 0), 0);
}

function classBenefitTable(cls, characters) {
    const rows = classBenefitRows(cls, characters);
    if (!rows.length) return '<p class="muted">対象のキャラクターがありません</p>';
    const best = rows[0].merged.total;

    // rank by the resulting total, independent of the current sort order
    const byTotal = rows.slice().sort((a, b) => b.merged.total - a.merged.total);
    const rank = new Map();
    byTotal.forEach((r, i) => {
        if (!rank.has(r.merged.total)) rank.set(r.merged.total, i + 1);
    });

    // best value per stat across the rows actually shown, so the highlight
    // follows the sort order the reader is looking at
    const top = {};
    STATS.forEach((s) => {
        top[s.key] = rows.reduce((m, r) => Math.max(m, r.merged[s.key]), Number.NEGATIVE_INFINITY);
    });

    return `
        <div class="tablewrap">
            <table class="classtable">
                <thead>
                    <tr>
                        <th class="sticky">キャラクター</th>
                        ${STATS.map((s) => `<th class="num">${esc(s.label)}</th>`).join('')}
                        <th class="num">合計</th>
                        <th class="num">素の合計</th>
                        <th class="num">順位</th>
                    </tr>
                </thead>
                <tbody>
                ${rows.map((r) => `
                    <tr${r.merged.total === best ? ' class="is-best"' : ''}>
                        <th class="sticky">${characterAvatar(r.c)}<a href="${esc(assetUrl('characters/' + encodeURIComponent(r.c.id) + '/'))}">${esc(r.c.name)}</a></th>
                        ${STATS.map((s) => {
                            const value = r.merged[s.key];
                            const origin = statValue(r.c.growth_rates, s.key) || 0;
                            const d = value - origin;
                            const cls = d > 0 ? 'up' : (d < 0 ? 'down' : '');
                            const delta = d === 0 ? '' : `<span class="delta">${d > 0 ? '+' : ''}${esc(d)}</span>`;
                            // the highest value in this stat's column
                            const isTop = value === top[s.key] ? ' is-top' : '';
                            return `<td class="num ${cls}${isTop}">${esc(value)}${delta}</td>`;
                        }).join('')}
                        <td class="num"><strong>${esc(r.merged.total)}</strong></td>
                        <td class="num">${esc(r.c.growth_rates.total)}</td>
                        <td class="num">${esc(rank.get(r.merged.total))}</td>
                    </tr>`).join('')}
                </tbody>
            </table>
        </div>`;
}

function renderClassDetail(cls, characters, container) {
    const badges = [];
    if (cls.tier) badges.push(`<span class="tag tag-class">${esc(cls.tier)}</span>`);
    if (cls.movement !== undefined) badges.push(`<span class="tag">移動力 ${esc(cls.movement)}</span>`);
    if (cls.move_type) badges.push(`<span class="tag">${esc(cls.move_type)}</span>`);
    if (cls.tp !== undefined) badges.push(`<span class="tag">TP ${esc(cls.tp)}</span>`);
    // 天翼兵・聖天翼兵は男子になれない
    const genderLock = [].concat(cls.excluded_genders || []);
    if (genderLock.length) {
        badges.push(`<span class="tag tag-class">${genderLock.map((g) => esc(g)).join('・')} 不可</span>`);
    }

    const info = rows([
        ['兵種スキル', cls.class_skill],
        ['マスタースキル', cls.master_skill],
        ['熟練度ボーナス', cls.weapon_exp_bonus],
        ['主要技能', cls.required_skills],
        ['選択技能', cls.skill_caps],
        ['解放条件', [cls.unlock_item, cls.unlock_note].filter(Boolean).join(' / ')]
    ]);

    const skills = classSkills(cls);
    const mainList = skillGradeList(skills.main);
    const choiceList = skillGradeList(skills.choices);

    container.innerHTML = `
        <div class="detail">
            <header class="detail-head">
                <div>
                    <h2 class="detail-name">${esc(cls.name)}</h2>
                    <div class="taglist">${badges.join('')}</div>
                </div>
                <a class="backlink" href="../">← 兵種一覧</a>
            </header>

            <section class="panel">
                <h3>成長ボーナス</h3>
                <p class="muted">素の成長率に加算される値です。負の値は 0 の左側、赤いバーで描いています。</p>
                ${growthGrid(cls.growth_bonus, state.scale)}
            </section>

            ${cls.description ? `<section class="panel"><h3>説明</h3><p class="effect">${esc(cls.description)}</p></section>` : ''}
            ${info ? `<section class="panel"><h3>条件</h3>${info}</section>` : ''}
            ${cls.usable_skills ? `<section class="panel"><h3>使用可能技能</h3>${tagList(cls.usable_skills)}</section>` : ''}

            <section class="panel">
                <h3>おすすめキャラクター</h3>
                <p class="muted">この兵種の主要技能・選択技能に一致するキャラクターです。キャラクター詳細のおすすめ兵種と同じ判定で、まず<strong>主要技能</strong>が苦手のキャラクターを最後にし、その中で一致している得意の上位のものほど上位になります（同じ基準の中では、一致した得意の個数 → 選択技能の苦手を含まない → 選択技能の等級が高い → 成長率が高い の順）。主要技能・選択技能の欄の上の説明どおり、得意と重なる技能は濃く、苦手なら赤く表示しています。兵種固定のキャラクターは、その固定兵種のページにだけ表示されます。</p>
                <div class="toolbar-inner">
                    <label class="control">
                        <span>主要技能</span>
                        <span class="rec-skill">${mainList.length ? esc(mainList.join(' / ')) : 'なし'}</span>
                    </label>
                    <label class="control">
                        <span>選択技能</span>
                        <span class="rec-skill">${choiceList.length ? esc(choiceList.join(' / ')) : 'なし'}</span>
                    </label>
                    <label class="control">
                        <span>表示件数</span>
                        <select id="class-reco-limit">
                            ${REC_CHAR_LIMIT_OPTIONS.map((n) => `<option value="${n}"${n === recommendClass.limit ? ' selected' : ''}>${n === 0 ? 'すべて' : `${n}件`}</option>`).join('')}
                        </select>
                    </label>
                </div>
                <div id="class-reco">${recommendCharacterTable(cls, characters)}</div>
            </section>

            <section class="panel">
                <h3>この兵種になった場合の成長率</h3>
                <p class="muted">各キャラクターの素の成長率に、この兵種の成長ボーナス（全キャラクター共通 合計 +${esc(bonusTotal(cls))}）を加えた値です。ステータスごとに、そのステータスで<strong>最も高いキャラクター</strong>の枠で囲みで表示しています。素からの増減は数字の横に小さく表示します。兵種固定のキャラクターは、その固定兵種のページにだけ表示されます。${esc(bestTotalNote(maxTotalRows(classBenefitRows(cls, characters), 'merged', 'total'), 'キャラクター'))}</p>
                <div class="toolbar-inner">
                    <label class="control">
                        <span>並び替え</span>
                        <select id="class-order">
                            <option value="total-desc"${classDetail.order === 'total-desc' ? ' selected' : ''}>加算後の合計が高い順</option>
                            <option value="name"${classDetail.order === 'name' ? ' selected' : ''}>名前順</option>
                        </select>
                    </label>
                </div>
                <div id="class-benefits">${classBenefitTable(cls, characters)}</div>
            </section>
        </div>`;

    const orderSelect = container.querySelector('#class-order');
    if (orderSelect) {
        orderSelect.addEventListener('change', (event) => {
            classDetail.order = event.target.value;
            const host = container.querySelector('#class-benefits');
            if (host) host.innerHTML = classBenefitTable(cls, characters);
        });
    }
    const recoSelect = container.querySelector('#class-reco-limit');
    if (recoSelect) {
        recoSelect.addEventListener('change', (event) => {
            recommendClass.limit = Number(event.target.value);
            const host = container.querySelector('#class-reco');
            if (host) host.innerHTML = recommendCharacterTable(cls, characters);
        });
    }
}

async function loadClassDetailPage(id) {
    const container = document.getElementById('class-detail');
    if (!container) return;

    try {
        const [classes, characters] = await Promise.all([
            fetchJson({ file: 'data/classes.json' }),
            fetchJson({ file: 'data/characters.json' })
        ]);
        state.scale = rateScale(classes);
        const cls = classes.find((c) => c.id === id || c.name === id);
        if (!cls) {
            container.innerHTML = emptyState('兵種が見つかりません');
            return;
        }
        document.title = `${cls.name} - 兵種`;
        renderClassDetail(cls, characters, container);
        loadMeta();
    } catch (error) {
        console.error('Failed to load the class detail page', error);
        container.innerHTML = `
            <div class="card empty">
                <div class="card-image">⚔️</div>
                <div class="card-content">
                    <h3 class="card-name">データを読み込めませんでした</h3>
                    <p class="muted">サーバー経由でアクセスしてください</p>
                </div>
            </div>`;
    }
}

/** 1つのルートの交渉条件のセル。交渉が無ければ空文字 */
function negotiationCell(entry) {
    if (!entry || !entry.negotiation) return '';
    const level = entry.negotiation_difficulty;
    const label = level ? (NEGOTIATION_LABELS[level] || level) : '';
    return `<span class="tag tag-nego">${label ? '交渉 ' + esc(label) : '交渉'}</span>`;
}

/** 武器・戦技・魔法で並び替えられる数値項目 */
const COMBAT_STAT_KEYS = new Set(COMBAT_STAT_LABELS.map((s) => s.key));

const STAT_KEYS = new Set(STATS.map((s) => s.key));

/* ----------------------------------------------- skill affinity matrix -- */

/**
 * キャラクター x 技能のマトリクス。得意=緑 / 使用可能=灰 / 苦手=赤 で
 * 一目で相性が見える。技能を軸に「どのキャラが得意か」を逆引きできる。
 * characters 一覧の view として表示する。
 *
*/

/** そのキャラが持つ技能（得意・使用可能・苦手の和集合） */
function allSkillsOf(character) {
    const set = new Set();
    [].concat(character.forte_skills || [], character.usable_skills || [], character.weak_skills || []).forEach((s) => set.add(s));
    return set;
}

/** データに出現する全技能。登場数の多い順に、同じ数なら名前順で安定排序。 */
function allSkillNames(characters) {
    const counts = new Map();
    (characters || []).forEach((c) => {
        allSkillsOf(c).forEach((skill) => counts.set(skill, (counts.get(skill) || 0) + 1));
    });
    return Array.from(counts.keys()).sort((a, b) => {
        const d = (counts.get(b) || 0) - (counts.get(a) || 0);
        return d !== 0 ? d : a.localeCompare(b, 'ja');
    });
}

/** 1 セルの値と色区分: 'forte' | 'usable' | 'weak' | null(得意でも苦手でもなく該当なし) */
function affinityOf(character, skill) {
    const forte = (character.forte_skills || []).indexOf(skill) !== -1;
    const weak = (character.weak_skills || []).indexOf(skill) !== -1;
    if (forte && weak) return 'both';              // 両方ある（データ上稀）
    if (forte) return 'forte';
    if (weak) return 'weak';
    const usable = (character.usable_skills || []).indexOf(skill) !== -1;
    return usable ? 'usable' : null;
}

function affinityGlyph(affinity) {
    if (affinity === 'forte') return '得意';
    if (affinity === 'weak') return '苦手';
    if (affinity === 'both') return '得意/苦手';
    if (affinity === 'usable') return '可';
    return '';
}

/** 技能マトリクスの表。行=キャラクター、列=技能。セルは得意/可/苦手。 */
function renderAffinityMatrix(list) {
    if (!list.length) return emptyState('キャラクターが見つかりません');
    // The columns come from every character, not from the filtered rows, so the
    // header keeps a stable set of skills while the reader searches or sorts.
    // Filtering decides the rows; a column that vanished with the row would make
    // the table reflow on every keystroke.
    const skills = allSkillNames(state.data);
    if (!skills.length) return '<p class="muted">技能データがありません</p>';

    const head = `
        <thead>
            <tr>
                <th class="sticky">キャラ</th>
                ${skills.map((s) => `<th class="num" title="${esc(s)}">${esc(s)}</th>`).join('')}
            </tr>
        </thead>`;

    const body = list.map((c) => `
        <tr>
            <th class="sticky">${characterAvatar(c)}<a href="${encodeURIComponent(c.id)}/">${esc(c.name)}</a></th>
            ${skills.map((skill) => {
                const aff = affinityOf(c, skill);
                const cls = aff ? ' is-' + aff : '';
                const label = affinityGlyph(aff);
                return `<td class="num matrix${cls}" title="${esc(c.name)} ${esc(skill)}">${esc(label)}</td>`;
            }).join('')}
        </tr>`).join('');

    return `
        <div class="tablewrap">
            <table class="affinity">
                ${head}
                <tbody>${body}</tbody>
            </table>
        </div>
        <p class="muted matrix-legend">
            <span class="legend-item is-forte">得意</span>得意の技能。
            <span class="legend-item is-usable">可</span>使用可能。
            <span class="legend-item is-weak">苦手</span>苦手の技能。
            選択中の検索・あ行ジャンプ・並び替えがそのまま反映されます。
        </p>`;
}

/* ------------------------------------------ faction sections (by 所属) -- */

/**
 * 所属・勢力ごとにグルーピングした一覧。並びは五十音順で、
 * 出典に所属の記載が無いキャラクターは最後にまとめる。
 */
function renderFactionSections(list) {
    const groups = new Map();
    list.forEach((c) => {
        const key = c.faction || '';
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(c);
    });
    const keys = Array.from(groups.keys()).sort((a, b) => {
        if (!a) return 1;
        if (!b) return -1;
        return a.localeCompare(b, 'ja');
    });
    const out = keys.map((key) => {
        const members = groups.get(key).slice()
            .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
        return `
            <section class="panel">
                <h3>${key ? esc(key) : '所属の記載なし'} <span class="muted">${members.length}人</span></h3>
                <div class="faction-members">
                    ${members.map((c) => `
                        <a class="faction-member" href="${assetUrl('characters/' + encodeURIComponent(c.id) + '/')}">
                            ${characterAvatar(c)}<span>${esc(c.name)}</span>
                        </a>`).join('')}
                </div>
            </section>`;
    }).join('');
    return `
        <p class="muted">所属・勢力は redfreshet の「所属・勢力」一覧に基づきます。記載の無いキャラクターは最後にまとめています。</p>
        ${out}`;
}

/* ------------------------------------------- recruit schedule (by route) -- */

/**
 * ルートごとに「そのルートで誰が参加できるか」をしきい値の低い順に並べる表。
 * 加入条件（名声Lv / 支援Lv）はしきい値なので、低い方が早く参加できる。
 * data/characters.json の recruit のみを使うので、推測は入らない。
 */

/** 参加できるキャラクターがいるルートのみ（全員対象外のルートは落とす）。 */
function activeRoutes(characters) {
    return ROUTES.filter((r) =>
        (characters || []).some((c) => {
            const e = (c.recruit || {})[r.id];
            return e && e.method !== '対象外';
        })
    );
}

/** 章の並び順。"3章" と "2区分" はどちらも数値 3 / 2 に取る。 */
function stageOrder(stage) {
    return chapterNumber(stage);
}

/** そのキャラクターのそのルートでの参加条件。対象外・情報なしは null。 */
function scheduleEntry(character, routeId) {
    const e = (character.recruit || {})[routeId];
    if (!e || e.method === '対象外' || !e.stage) return null;
    return {
        character,
        routeId,
        method: e.method || '',
        part: e.part || '',
        stage: e.stage,
        order: stageOrder(e.stage),
        place: e.place || '',
        support: e.support_level,
        fame: e.fame_level,
        note: e.condition || e.note || ''
    };
}

function scheduleCell(entry) {
    if (entry.support === undefined && entry.fame === undefined) {
        return `<span class="cell-main">${esc(entry.method)}</span><span class="cell-sub">${esc([entry.part, entry.place].filter(Boolean).join(' '))}</span>`;
    }
    // 名声 -> 支援 の順で表示する（並び順と読み方に揃える）
    const parts = [];
    if (entry.fame !== undefined) parts.push('名声' + esc(entry.fame));
    if (entry.support !== undefined) parts.push('支援' + esc(entry.support));
    return `<span class="cell-main">${parts.join(' / ')}</span><span class="cell-sub">${esc(entry.place)}</span>`;
}

/** ルートごとにグルーピングした参加表。 */
function renderRecruitSchedule(characters) {
    const routes = activeRoutes(characters);
    if (!routes.length) return emptyState('参加条件がありません');

    const out = [];
    routes.forEach((route) => {
        const rows = [];
        (characters || []).forEach((c) => {
            const e = scheduleEntry(c, route.id);
            if (e) rows.push(e);
        });
        if (!rows.length) return;
        // 名声Lv の低い順 -> 支援Lv の低い順 -> 章の早い順 -> 名前順。
        // 名声と支援はしきい値なので、低い方が早く参加できる。
        // どちらも無い（章だけで参加できる）ものは、しきい値なしとして最後に置く。
        const levelOrLast = (v) => (v === undefined ? Infinity : v);
        rows.sort((a, b) => {
            const af = levelOrLast(a.fame);
            const bf = levelOrLast(b.fame);
            if (af !== bf) return af - bf;
            const as = levelOrLast(a.support);
            const bs = levelOrLast(b.support);
            if (as !== bs) return as - bs;
            if (a.order !== b.order) return a.order - b.order;
            return a.character.name.localeCompare(b.character.name, 'ja');
        });

        out.push(`
            <section class="panel">
                <h3>${esc(route.label)} <span class="muted">${rows.length}人</span></h3>
                <div class="tablewrap">
                    <table class="schedule">
                        <thead>
                            <tr>
                                <th class="sticky">キャラ</th>
                                <th class="num">章</th>
                                <th>加入条件</th>
                                <th>備考</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${rows.map((e) => `
                                <tr>
                                    <th class="sticky">${characterAvatar(e.character)}<a href="${assetUrl('characters/' + encodeURIComponent(e.character.id) + '/')}">${esc(e.character.name)}</a></th>
                                    <td class="num">${esc(e.stage)}</td>
                                    <td>${scheduleCell(e)}</td>
                                    <td class="muted">${esc(e.note)}</td>
                                </tr>`).join('')}
                        </tbody>
                    </table>
                </div>
            </section>`);
    });

    return `
        <p class="muted">
            参加条件は「その値に達すれば参加できる」しきい値です。先に条件を満たしておけば、掲載の章より前からでも参加できます。並び順は名声Lv、支援Lv の低い順で、同じ場合は章の早い順です。
        </p>
        ${out.join('')}`;
}

/* ------------------------------------------------------------ back links -- */

/**
 * スキルの「保有者」をキャラ詳細へ、キャラ詳細の個人スキル・血印を
 * スキル一覧へ互相リンクさせる。データは追加せず、動線だけを繋ぐ。
 */

/** owners の値からキャラクターの id に解決できたものだけを返す。 */
function resolveOwners(owners, characters) {
    if (!owners || !owners.length) return [];
    const known = new Map((characters || []).map((c) => [c.name, c]));
    return owners.map((name) => ({ name, character: known.get(name) || null }));
}

/** スキルの保有者。キャラクターが見つかったものはリンクにする。 */
function ownerLinks(owners, characters) {
    const resolved = resolveOwners(owners, characters);
    if (!resolved.length) return '';
    return `
        <div class="card-block">
            <h4>保有者</h4>
            <div class="taglist">
                ${resolved.map((o) => (o.character
                    ? `<a class="tag tag-owner" href="${assetUrl('characters/' + encodeURIComponent(o.character.id) + '/')}">${esc(o.name)}</a>`
                    : `<span class="tag">${esc(o.name)}</span>`
                )).join('')}
            </div>
        </div>`;
}

/** スキルの詳細ページ用のリンク付き保有者（characters が要る場面で使う）。 */
function skillOwnerLinks(owners, characters) {
    return ownerLinks(owners, characters);
}

/** キャラクター詳細の個人スキル・血印名を、スキル一覧の検索文字列に繋ぐ。 */
function skillRefLink(name) {
    if (!name) return '';
    const q = encodeURIComponent(name);
    return `<a class="skill-ref" href="${assetUrl('skills/')}?q=${q}">${esc(name)}</a>`;
}

/* ------------------------------------------------- blaze arts (no values) -- */

/**
 * Blaze arts numeric fields (obtain / power / range / hit / critical / stat_bonus)
 * are already read from col_11..col_16 by tools/build-from-game8.ps1, but
 * data/skills.json contains none of those keys at all. The upstream JSON has no
 * values in those columns, so the columns render empty on purpose rather than
 * because a mapping is missing. If the data ever gains them, they show up here
 * with no further change.
 */

function hasBlazeValues(skill) {
    return ['obtain', 'power', 'range', 'hit', 'critical', 'stat_bonus']
        .some((k) => skill[k] !== undefined && skill[k] !== null && skill[k] !== '');
}

/** Says why a blaze arts card has no numbers, instead of leaving a blank. */
function blazeValueNote(item) {
    if (!item || item.type !== 'ブレイズアーツ') return '';
    if (hasBlazeValues(item)) return '';
    return '<p class="muted blaze-note">' + '威力・射程・命中などの数値は Game8 のデータに載っていないため、表示できません。' + '</p>';
}

/* ------------------------------------------------------- hidden events -- */

/** "2章" -> 2, so a chapter column can sort numerically instead of by text. */
function chapterNumber(chapter) {
    const m = /(\d+)/.exec(String(chapter || ''));
    return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
}

/**
 * The events file is grouped by route rather than a flat list, so it gets its
 * own renderer instead of the shared card/table views. The search box, the sort
 * select and the result counter are the shared toolbar's, so they behave the
 * same as on the other pages.
 */
function eventRows() {
    const data = state.events || {};
    const sections = data.sections || [];
    const query = state.query;

    const wanted = state.eventRoute === 'all'
        ? sections
        : sections.filter((s) => s.route === state.eventRoute);

    const rows = [];
    wanted.forEach((section, sectionIndex) => {
        (section.events || []).forEach((event) => {
            // a hidden event matches on its chapter, name and condition text
            if (query) {
                const hay = [event.chapter, event.name, event.condition]
                    .filter(Boolean).join(' ').toLowerCase();
                if (hay.indexOf(query) === -1) return;
            }
            rows.push({ event, section, sectionIndex });
        });
    });

    if (state.sort === 'chapter') {
        rows.sort((a, b) =>
            a.sectionIndex - b.sectionIndex ||
            chapterNumber(a.event.chapter) - chapterNumber(b.event.chapter) ||
            a.event.name.localeCompare(b.event.name, 'ja'));
    } else if (state.sort === 'name') {
        rows.sort((a, b) =>
            a.event.name.localeCompare(b.event.name, 'ja') ||
            a.sectionIndex - b.sectionIndex);
    }
    // 'route' keeps the file order (by route, then chapter, then name)

    return rows;
}

/**
 * 隠しイベントと外伝を1つの表にまとめるための行を作る。
 * 外伝はルートごとに章と期日が変わるので、ルートごとに1行へ展開する。
 * タリムーン外伝のように発生時期が2回あるものは、複数行になる。
 * from の無いルートは「発生しない」ので、表示しない。
 */
function gaidenRows() {
    const data = state.events || {};
    const list = data.gaiden || [];
    const query = state.query;

    const rows = [];
    list.forEach((gaiden, gaidenIndex) => {
        const windows = gaiden.windows || [];
        const hit = (text) => text && text.toLowerCase().indexOf(query) !== -1;
        if (query) {
            // 章や期日、依頼場所、報酬のどれかに当たらなければ出さない
            const inWindow = windows.some((w) => hit(w.chapter) || hit(w.from) || hit(w.to));
            const inReward = gaiden.reward && (
                hit(gaiden.reward.material) || hit(gaiden.reward.gold) ||
                (gaiden.reward.unlocks || []).some((n) => hit(n)) || hit(gaiden.reward.extra)
            );
            if (!hit(gaiden.name) && !hit(gaiden.title) && !hit(gaiden.location) &&
                !inWindow && !inReward) return;
        }
        const matched = (state.eventRoute === 'all'
            ? windows
            : windows.filter((w) => w.route === state.eventRoute))
            // 発生しないルートは表に出さない
            .filter((w) => w.from);
        if (!matched.length) return;
        matched.forEach((w) => {
            rows.push({ gaiden, window: w, gaidenIndex, routeId: w.route });
        });
    });

    if (state.sort === 'chapter') {
        rows.sort((a, b) =>
            chapterNumber(a.window.chapter) - chapterNumber(b.window.chapter) ||
            a.gaidenIndex - b.gaidenIndex);
    } else if (state.sort === 'name') {
        rows.sort((a, b) =>
            a.gaiden.name.localeCompare(b.gaiden.name, 'ja') ||
            a.gaidenIndex - b.gaidenIndex ||
            dateString(a.window.from).localeCompare(dateString(b.window.from)));
    }
    // 'route' keeps the file order (by route, then gaiden)

    return rows;
}

/** 「1449/10/16(火)」を比較できる形（数字だけ）にする */
function dateString(value) {
    return String(value || '').replace(/[^0-9]/g, '');
}

/** 外伝の行を、隠しイベントと同じ列構成（章／項目／条件／期日）にそろえる */
function gaidenCells(row) {
    const g = row.gaiden;
    const w = row.window;
    // 発生しないルートは行ごと出さないので、ここに来る window には必ず from がある
    const period = `${esc(w.from)}〜${esc(w.to)}`;

    // 条件欄に、依頼場所と報酬をまとめて入れる
    const reward = g.reward || {};
    const bits = [];
    if (g.location) bits.push(`依頼場所: ${esc(g.location)}`);
    if ((reward.unlocks || []).length) bits.push(`スカウト解放: ${reward.unlocks.map((n) => esc(n)).join('、')}`);
    if (reward.extra) bits.push(esc(reward.extra));
    if (reward.material) bits.push(esc(reward.material));
    if (reward.gold) bits.push(esc(reward.gold));
    if (reward.fame) bits.push(`名声値 ${reward.fame}`);
    if (reward.bonus) bits.push(`追加報酬: ${esc(reward.bonus)}`);

    const title = g.title ? `<br><span class="muted">${esc(g.title)}</span>` : '';
    return {
        chapter: esc(w.chapter),
        name: `${esc(g.name)}${title}`,
        condition: bits.join('<br>'),
        period,
    };
}

function renderEventList() {
    const list = listElement('events');
    if (!list) return;
    const rows = eventRows();
    const gRows = gaidenRows();

    const count = document.getElementById('result-count');
    // 外伝も同じ検索・ルート絞り込みを使い、同じ表に並ぶので件数は合算する
    if (count) count.textContent = `${rows.length + gRows.length} 件`;

    if (!rows.length && !gRows.length) {
        list.innerHTML = `<p class="muted">該当する隠しイベントがありません</p>`;
        return;
    }

    // ルートごとにまとめる。ルート順の並びは ROUTES の定義に従い、
    // ルート絞り込みや検索でも見出しが残るようにする。
    const order = state.eventRoute === 'all'
        ? ROUTES
        : ROUTES.filter((r) => r.id === state.eventRoute);

    const html = order.map((route) => {
        const events = rows
            .filter((row) => row.section.route === route.id)
            .sort((a, b) => chapterNumber(a.event.chapter) - chapterNumber(b.event.chapter));
        const gaiden = gRows.filter((row) => row.routeId === route.id);
        if (!events.length && !gaiden.length) return '';

        // 見出しは隠しイベントのものを流用し、外伝だけのルートは「ルート名（外伝）」とする
        const label = events.length ? events[0].section.label : `${route.label}（外伝）`;
        const body = [
            ...events.map((row) => `
                            <tr>
                                <th class="sticky">${esc(row.event.chapter)}</th>
                                <td><strong>${esc(row.event.name)}</strong></td>
                                <td class="muted">${esc(row.event.condition)}</td>
                                <td></td>
                            </tr>`),
            ...gaiden.map((row) => {
                const c = gaidenCells(row);
                return `
                            <tr>
                                <th class="sticky">${c.chapter}</th>
                                <td><strong>${c.name}</strong></td>
                                <td class="muted">${c.condition}</td>
                                <td>${c.period}</td>
                            </tr>`;
            }),
        ].join('');

        return `
        <div class="panel">
            <h3>${esc(label)}</h3>
            <div class="tablewrap">
                <table class="classtable">
                    <thead>
                        <tr>
                            <th class="sticky">章</th>
                            <th>項目</th>
                            <th>条件</th>
                            <th>期日</th>
                        </tr>
                    </thead>
                    <tbody>${body}
                    </tbody>
                </table>
            </div>
        </div>`;
    }).join('');

    list.innerHTML = html;
}

/** the events file is an object, not a flat array, so it gets its own toolbar */
function buildEventToolbar() {
    const list = listElement('events');
    if (!list) return;
    const host = document.getElementById('toolbar') || (() => {
        const div = document.createElement('div');
        div.id = 'toolbar';
        list.parentNode.insertBefore(div, list);
        return div;
    })();

    const options = SORT_OPTIONS.events;
    if (!options.some((o) => o.value === state.sort)) state.sort = options[0].value;

    const routeOptions = [{ id: 'all', label: 'すべてのルート' }].concat(ROUTES);

    host.innerHTML = `
        <div class="toolbar-inner">
            <input id="search" class="search" type="search" placeholder="イベント名・条件で検索" value="${esc(state.query)}">
            <label class="control" id="event-route-control">
                <span>ルート</span>
                <select id="event-route">
                    ${routeOptions.map((r) => `<option value="${esc(r.id)}"${r.id === state.eventRoute ? ' selected' : ''}>${esc(r.label)}</option>`).join('')}
                </select>
            </label>
            <label class="control">
                <span>並び替え</span>
                <select id="sort">
                    ${options.map((o) => `<option value="${esc(o.value)}"${o.value === state.sort ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}
                </select>
            </label>
            <span class="result-count" id="result-count"></span>
        </div>`;

    const search = host.querySelector('#search');
    search.addEventListener('input', (event) => {
        state.query = event.target.value.trim().toLowerCase();
        renderEventList();
        syncUrl();
    });
    host.querySelector('#sort').addEventListener('change', (event) => {
        state.sort = event.target.value;
        renderEventList();
        syncUrl();
    });
    host.querySelector('#event-route').addEventListener('change', (event) => {
        state.eventRoute = event.target.value;
        renderEventList();
        syncUrl();
    });
}

async function loadEventPage() {
    const list = listElement('events');
    if (!list) return;
    try {
        const data = await fetchJson({ file: 'data/events.json' });
        state.events = data || {};
    } catch (error) {
        console.error('Failed to load data/events.json', error);
        list.innerHTML = `
            <div class="card empty">
                <div class="card-image">📜</div>
                <div class="card-content">
                    <h3 class="card-name">データを読み込めませんでした</h3>
                    <p class="muted">サーバー経由でアクセスしてください</p>
                </div>
            </div>`;
        return;
    }

    // reuse the shared query-string reader, then keep only the keys that apply
    readUrl();
    if (state.eventRoute !== 'all' && !ROUTES.some((r) => r.id === state.eventRoute)) {
        state.eventRoute = 'all';
    }
    buildEventToolbar();
    renderEventList();
    loadMeta();
}


const SORT_OPTIONS = {
    characters: [
        { value: 'default', label: 'データ順' },
        { value: 'name', label: '名前（昇順）' },
        { value: 'name-desc', label: '名前（降順）' },
        { value: 'total', label: '成長合計が高い順' },
        { value: 'total-asc', label: '成長合計が低い順' },
        { value: 'hp', label: 'HP が高い順' },
        { value: 'str', label: '力 が高い順' },
        { value: 'mag', label: '魔力 が高い順' },
        { value: 'spd', label: '速さ が高い順' },
        { value: 'dex', label: '技 が高い順' },
        { value: 'def', label: '守備 が高い順' },
        { value: 'res', label: '魔防 が高い順' },
        { value: 'lck', label: '幸運 が高い順' },
        { value: 'cha', label: '魅力 が高い順' },
        { value: 'hp-asc', label: 'HP が低い順' },
        { value: 'str-asc', label: '力 が低い順' },
        { value: 'mag-asc', label: '魔力 が低い順' },
        { value: 'spd-asc', label: '速さ が低い順' },
        { value: 'dex-asc', label: '技 が低い順' },
        { value: 'def-asc', label: '守備 が低い順' },
        { value: 'res-asc', label: '魔防 が低い順' },
        { value: 'lck-asc', label: '幸運 が低い順' },
        { value: 'cha-asc', label: '魅力 が低い順' }
    ],
    classes: [
        { value: 'tier', label: '階級順' },
        { value: 'name', label: '名前順' },
        { value: 'movement', label: '移動力が高い順' }
    ],
    skills: [
        { value: 'type', label: '種別順' },
        { value: 'name', label: '名前順' }
    ],
    items: [{ value: 'name', label: '名前順' }],
    gear: [
        { value: 'name', label: '名前順' },
        { value: 'weight', label: '重さが重い順' },
        { value: 'def', label: '守備が高い順' },
        { value: 'mag', label: '魔力が高い順' },
        { value: 'res', label: '魔防が高い順' },
        { value: 'hit', label: '命中が高い順' },
        { value: 'avoid', label: '回避が高い順' }
    ],
    events: [
        { value: 'route', label: 'ルート順' },
        { value: 'chapter', label: '章順' },
        { value: 'name', label: '名前順' }
    ],
    weapons: [
        { value: 'name', label: '名前順' },
        { value: 'kind', label: '種別順' },
        { value: 'curse', label: '呪宝を先に' },
        { value: 'power', label: '威力が高い順' },
        { value: 'hit', label: '命中が高い順' },
        { value: 'crit', label: '必殺が高い順' },
        { value: 'avoid', label: '回避が高い順' },
        { value: 'weight', label: '重さが重い順' },
        { value: 'weight-asc', label: '重さが軽い順' },
        { value: 'durability', label: '耐久値が高い順' }
    ],
    arts: [
        { value: 'name', label: '名前順' },
        { value: 'skill', label: '系統順' },
        { value: 'power', label: '威力が高い順' },
        { value: 'hit', label: '命中が高い順' },
        { value: 'crit', label: '必殺が高い順' },
        { value: 'cost', label: '消費が少ない順' }
    ],
    magic: [
        { value: 'name', label: '名前順' },
        { value: 'element', label: '系統順' },
        { value: 'kind', label: '分類順' },
        { value: 'power', label: '威力が高い順' },
        { value: 'hit', label: '命中が高い順' },
        { value: 'crit', label: '必殺が高い順' },
        { value: 'uses', label: '回数が多い順' }
    ]
};

/* --------------------------------------------------------------- tsv -- */

/**
 * The visible table as TSV, so it pastes straight into Excel or Sheets.
 * Whitespace inside a cell is collapsed so it cannot break the column count,
 * and the sort marker (▲ / ▼) is dropped so a header pastes as plain text.
 */
function tableToTsv(table) {
    const lines = [];
    table.querySelectorAll('tr').forEach((tr) => {
        const cells = [];
        tr.querySelectorAll('th, td').forEach((cell) => {
            cells.push((cell.textContent || '')
                .replace(/[\u25B2\u25BC\u25B6\u25C0]/g, '')
                .replace(/\s+/g, ' ')
                .trim());
        });
        if (cells.length) lines.push(cells.join('\t'));
    });
    return lines.join('\r\n');
}

async function copyTable(button) {
    const table = document.querySelector('#characters-list table');
    if (!table) return;
    const text = tableToTsv(table);
    const idle = button.getAttribute('data-idle') || button.textContent;
    const say = (message, bad) => {
        button.textContent = message;
        button.classList.toggle('is-error', !!bad);
        setTimeout(() => {
            button.textContent = idle;
            button.classList.remove('is-error');
        }, 1800);
    };
    try {
        await navigator.clipboard.writeText(text);
        say('コピーしました');
    } catch (error) {
        // clipboard API needs a secure context / permission; fall back to a
        // hidden textarea + execCommand, which still works over plain http
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
        document.body.appendChild(area);
        area.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
        document.body.removeChild(area);
        say(ok ? 'コピーしました' : 'コピーできませんでした', !ok);
    }
}

/* ---------------------------------------------------------- url state -- */

const LIST_VIEWS = ['cards', 'table', 'names', 'compare', 'matrix', 'schedule', 'factions'];

/**
 * Restore the view state from the query string, so a filtered or re-sorted
 * view survives a reload and can be shared as a link. Unknown values are
 * dropped rather than trusted, because the URL is user-editable.
 */
function readUrl() {
    const params = new URLSearchParams(window.location.search);
    const one = (key) => { const v = params.get(key); return (v === null || v === '') ? null : v; };

    const q = one('q');
    if (q !== null) state.query = q.toLowerCase();
    const sort = one('sort');
    if (sort !== null) state.sort = sort;
    const view = one('view');
    if (view !== null && LIST_VIEWS.indexOf(view) !== -1) state.view = view;
    const route = one('route');
    if (route !== null && ROUTES.some((r) => r.id === route)) state.tableRoute = route;
    const order = one('order');
    if (order !== null) state.tableOrder = order;
    const initial = one('initial');
    if (initial !== null && KANA_ROWS.some((r) => r.id === initial)) state.initial = initial;
    const faction = one('faction');
    if (faction !== null) state.faction = faction;
    const eroute = one('eroute');
    if (eroute !== null && ROUTES.some((r) => r.id === eroute)) state.eventRoute = eroute;
    // the selection lives in localStorage; the query string is just a mirror.
    // Unknown ids are dropped so a stale link cannot show a broken comparison.
    const cmp = one('cmp');
    if (cmp !== null && state.data.length) {
        const known = new Set(state.data.map((c) => c.id));
        state.compare = cmp.split(',').filter((id) => known.has(id)).slice(0, COMPARE_MAX);
    }
}

/** Mirror the state back into the query string. replaceState rather than
 *  pushState: typing in the search box must not fill up the back button.
 *  Debounced because renderList() runs on every keystroke. */
let urlTimer = null;

function syncUrl() {
    if (!state.type) return;
    if (urlTimer) clearTimeout(urlTimer);
    urlTimer = setTimeout(flushUrl, 120);
}

function flushUrl() {
    urlTimer = null;
    if (!state.type) return;
    const params = new URLSearchParams();
    if (state.query) params.set('q', state.query);
    // 'route' is the events page's default order, so writing it would add noise
    const isEvent = state.type === 'events';
    if (!isEvent && state.sort && state.sort !== 'default') params.set('sort', state.sort);
    if (state.view !== 'cards') params.set('view', state.view);
    if (state.tableRoute !== 'kai') params.set('route', state.tableRoute);
    if (state.tableOrder !== 'both') params.set('order', state.tableOrder);
    if (state.initial) params.set('initial', state.initial);
    if (state.faction) params.set('faction', state.faction);
    if (isEvent && state.eventRoute !== 'all') params.set('eroute', state.eventRoute);
    if (state.type === 'characters' && state.compare.length) params.set('cmp', state.compare.join(','));
    const qs = params.toString();
    const url = window.location.pathname + (qs ? '?' + qs : '');
    if (url !== window.location.pathname + window.location.search) {
        window.history.replaceState(null, '', url);
    }
}

/** Views that are only reachable from the characters page. */
const CHARACTER_VIEWS = ['table', 'names', 'compare', 'matrix', 'schedule', 'factions'];

/** Drop state that does not apply to this page (e.g. view=names on /items/). */
function validateState() {
    const options = SORT_OPTIONS[state.type] || SORT_OPTIONS.items;
    if (!options.some((o) => o.value === state.sort)) {
        state.sort = options.some((o) => o.value === 'default') ? 'default' : options[0].value;
    }
    if (state.type !== 'characters' || CHARACTER_VIEWS.indexOf(state.view) === -1) {
        state.view = 'cards';
    }
    // URL 由来の所属は実在する値だけを残す（手で編集された ?faction= 対策）
    if (state.faction && !factionOptions().some((o) => o.value === state.faction)) {
        state.faction = '';
    }
}

function buildToolbar() {
    const list = listElement(state.type);
    if (!list) return;
    const host = document.getElementById('toolbar') || (() => {
        const div = document.createElement('div');
        div.id = 'toolbar';
        list.parentNode.insertBefore(div, list);
        return div;
    })();

    const options = SORT_OPTIONS[state.type] || SORT_OPTIONS.items;
    const needsDefault = options.some((o) => o.value === 'default');

    // the a-z jump strip sits between the toolbar and the list
    if (!document.getElementById('jump')) {
        const jump = document.createElement('div');
        jump.id = 'jump';
        list.parentNode.insertBefore(jump, list);
        jump.addEventListener('click', (event) => {
            const button = event.target.closest('button[data-initial]');
            if (!button) return;
            state.initial = button.dataset.initial;
            renderList();
        });
    }

    // sticky tray for the comparison picks
    if (!document.getElementById('cmp-tray')) {
        const tray = document.createElement('div');
        tray.id = 'cmp-tray';
        tray.hidden = true;
        list.parentNode.insertBefore(tray, list);
        tray.addEventListener('click', (event) => {
            const chip = event.target.closest('.cmp-chip');
            if (chip) { toggleCompare(chip.dataset.cmp); return; }
            if (event.target.closest('#cmp-go')) {
                state.view = 'compare';
                const select = document.getElementById('view');
                if (select) select.value = 'compare';
                renderList();
            }
        });
    }

    host.innerHTML = `
        <div class="toolbar-inner">
            <input id="search" class="search" type="search" placeholder="名前・効果・技能で検索" value="${esc(state.query)}">
            <label class="control" id="sort-control">
                <span>並び替え</span>
                <select id="sort">
                    ${options.map((o) => `<option value="${esc(o.value)}"${o.value === state.sort ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}
                </select>
            </label>
            ${state.type === 'characters' ? `
            <label class="control" id="faction-control">
                <span>所属</span>
                <select id="faction">
                    ${factionOptions().map((o) => `<option value="${esc(o.value)}"${o.value === state.faction ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}
                </select>
            </label>
            <label class="control" id="view-control">
                <span>表示</span>
                <select id="view">
                    <option value="cards"${state.view === 'cards' ? ' selected' : ''}>カード</option>
                    <option value="table"${state.view === 'table' ? ' selected' : ''}>加入条件の早見表</option>
                    <option value="names"${state.view === 'names' ? ' selected' : ''}>成長率一覧表</option>
                    <option value="compare"${state.view === 'compare' ? ' selected' : ''}>比較</option>
                    <option value="matrix"${state.view === 'matrix' ? ' selected' : ''}>技相性マトリクス</option>
                    <option value="schedule"${state.view === 'schedule' ? ' selected' : ''}>参加スケジュール</option>
                    <option value="factions"${state.view === 'factions' ? ' selected' : ''}>所属・勢力</option>
                </select>
            </label>
            <span class="control" id="table-controls" hidden>
                <label>
                    <span>ルート</span>
                    <select id="table-route">
                        ${ROUTES.map((r) => `<option value="${esc(r.id)}"${r.id === state.tableRoute ? ' selected' : ''}>${esc(r.label)}</option>`).join('')}
                    </select>
                </label>
                <label>
                    <span>並び替え</span>
                    <select id="table-order">
                        <option value="both"${state.tableOrder === 'both' ? ' selected' : ''}>名声 → 支援の少ない順</option>
                        <option value="fame"${state.tableOrder === 'fame' ? ' selected' : ''}>名声の少ない順</option>
                        <option value="support"${state.tableOrder === 'support' ? ' selected' : ''}>支援の少ない順</option>
                        <option value="name"${state.tableOrder === 'name' ? ' selected' : ''}>名前順</option>
                    </select>
                </label>
            </span>` : ''}
            <span class="result-count" id="result-count"></span>
            <button type="button" id="copy-table" class="copy-btn" data-idle="表をコピー" hidden>表をコピー</button>
        </div>`;

    if (needsDefault === false && state.sort === 'default') {
        state.sort = options[0].value;
        host.querySelector('#sort').value = state.sort;
    }

    const search = host.querySelector('#search');
    search.addEventListener('input', (event) => {
        state.query = event.target.value.trim().toLowerCase();
        renderList();
    });
    host.querySelector('#sort').addEventListener('change', (event) => {
        state.sort = event.target.value;
        renderList();
    });
    const view = host.querySelector('#view');
    if (view) {
        view.addEventListener('change', (event) => {
            state.view = event.target.value;
            renderList();
        });
    }
    const tableRoute = host.querySelector('#table-route');
    if (tableRoute) {
        tableRoute.addEventListener('change', (event) => {
            state.tableRoute = event.target.value;
            renderList();
        });
    }
    const tableOrder = host.querySelector('#table-order');
    if (tableOrder) {
        tableOrder.addEventListener('change', (event) => {
            state.tableOrder = event.target.value;
            renderList();
        });
    }
    const faction = host.querySelector('#faction');
    if (faction) {
        faction.addEventListener('change', (event) => {
            state.faction = event.target.value;
            renderList();
        });
    }

    // Delegated on purpose: renderList() replaces the list's innerHTML, so a
    // listener bound to the header cells themselves would not survive a re-render.
    list.addEventListener('click', (event) => {
        const sortButton = event.target.closest('button[data-sort]');
        if (sortButton) { applyGrowthSort(sortButton.dataset.sort); return; }

        const cmpButton = event.target.closest('button[data-cmp]');
        if (cmpButton) {
            // false means the tray was full: flash the button instead of
            // silently ignoring the click
            if (!toggleCompare(cmpButton.dataset.cmp)) {
                cmpButton.classList.add('is-error');
                setTimeout(() => cmpButton.classList.remove('is-error'), 1200);
            }
            return;
        }

        if (event.target.closest('#cmp-clear')) {
            state.compare = [];
            saveCompare();
            renderList();
        }
    });

    const copyButton = host.querySelector('#copy-table');
    if (copyButton) copyButton.addEventListener('click', () => copyTable(copyButton));
}

/* ---------------------------------------------------- growth checker -- */

const GROWTH_STORAGE_KEY = 'fe.growth';
const GROWTH_MAX_LV = 99;

/**
 * 判定基準。stats が null の 'each' は能力ごとの判定（結果は各行に表示）。
 * 物理・魔法の対象は攻略記事の定義に合わせている。
 */
const GROWTH_CRITERIA = [
    { id: 'total',    label: '合計',       desc: '9つの能力すべて', stats: STATS.map((s) => s.key) },
    { id: 'physical', label: '物理',       desc: 'HP・力・技・速さ・守備', stats: ['hp', 'str', 'dex', 'spd', 'def'] },
    { id: 'magical',  label: '魔法',       desc: 'HP・魔力・速さ・魔防', stats: ['hp', 'mag', 'spd', 'res'] },
    { id: 'str-spd',  label: '力＋速さ',   desc: '', stats: ['str', 'spd'] },
    { id: 'mag-spd',  label: '魔力＋速さ', desc: '', stats: ['mag', 'spd'] },
    { id: 'def-res',  label: '守備＋魔防', desc: '', stats: ['def', 'res'] },
    { id: 'each',     label: '能力ごと',   desc: '9つの能力をそれぞれ判定', stats: null }
];

const GROWTH_VERDICTS = [
    { id: 'god',    label: '神成長', cls: 'v-god' },
    { id: 'good',   label: '良成長', cls: 'v-good' },
    { id: 'normal', label: '並',     cls: 'v-normal' },
    { id: 'bad',    label: 'へたれ', cls: 'v-bad' }
];

/** 上位％から4段階の判定へ（上位5%以内で神成長、下位25%でへたれ） */
function growthVerdict(percent) {
    if (percent === null || percent === undefined) return null;
    if (percent <= 5) return GROWTH_VERDICTS[0];
    if (percent <= 25) return GROWTH_VERDICTS[1];
    if (percent < 75) return GROWTH_VERDICTS[2];
    return GROWTH_VERDICTS[3];
}

function growthChar() {
    return (state.growthCharacters || []).find((c) => c.id === state.growth.charId) || null;
}

function growthClass(id) {
    return (state.growthClasses || []).find((c) => c.id === id) || null;
}

/** キャラ成長率＋兵種成長ボーナス（%） */
function growthRateFor(ch, cls, key) {
    const base = statValue(ch.growth_rates, key) || 0;
    const bonus = statValue((cls || {}).growth_bonus, key) || 0;
    return base + bonus;
}

/**
 * 育て方の区間プラン。segments[0] は加入時の兵種（Lvは固定）で、
 * 以降の入力は「そのLvで兵種に変わった」という区切り。
 * 戻り値は [{ cls, from, to, levels }]（levels はその区間で上がったLv数）。
 */
function growthPlan() {
    const ch = growthChar();
    if (!ch || !ch.start || ch.level_fixed) return null;
    const joinLv = ch.start.level;
    let current = Math.round(Number(state.growth.currentLevel));
    if (!Number.isFinite(current)) current = joinLv;
    current = Math.max(joinLv, Math.min(GROWTH_MAX_LV, current));
    const segs = [{ cls: growthClass(ch.start.class), from: joinLv, to: current }];
    let prev = joinLv;
    // 兵種固定のキャラは区間を追加できない。保存済みの区間があっても無視する
    (ch.class_fixed ? [] : (state.growth.segments || [])).forEach((seg) => {
        const cls = growthClass(seg.classId);
        if (!cls) return;
        let from = Math.round(Number(seg.from));
        if (!Number.isFinite(from)) return;
        from = Math.max(prev + 1, Math.min(current, from));
        segs[segs.length - 1].to = from;
        segs.push({ cls, from, to: current });
        prev = from;
    });
    segs.forEach((seg) => { seg.levels = Math.max(0, seg.to - seg.from); });
    return { ch, joinLv, current, segs };
}

/* ------------------------------------------------- growth expected -- */

/**
 * 期待値。加入時の能力値に「区間のレベル数×成長率」を足し、
 * 兵種の能力値補正は加入時の兵種との差分だけを加える
 * （登場時ステータスには加入時の兵種補正が乗っているとみなすため。
 * 判定の上位％は補正の扱いに依存しない。同じ育て方なら同じ補正が両方に乗る）。
 */
function growthExpected(plan, level, cls, extendLast) {
    const ch = plan.ch;
    const joinCls = growthClass(ch.start.class);
    const out = {};
    STATS.forEach((s) => {
        let value = statValue(ch.start.stats, s.key) || 0;
        plan.segs.forEach((seg, i) => {
            const segTo = (extendLast && i === plan.segs.length - 1) ? level : seg.to;
            const ups = Math.max(0, Math.min(segTo, level) - seg.from);
            value += ups * growthRateFor(ch, seg.cls, s.key) / 100;
        });
        const bonus = (statValue((cls || {}).stat_bonus, s.key) || 0)
            - (statValue((joinCls || {}).stat_bonus, s.key) || 0);
        out[s.key] = value + bonus;
    });
    return out;
}

/**
 * 対象能力の増加分の確率分布（dist[k] = 増加が k になる確率）。
 * レベルアップごとに能力ごと独立で「成長率%」だけ上がる二項試行として、
 * 動的計画法で厳密に畳み込む。
 */
function growthDistribution(plan, statKeys) {
    let dist = [1];
    plan.segs.forEach((seg) => {
        for (let i = 0; i < seg.levels; i += 1) {
            statKeys.forEach((key) => {
                const p = Math.max(0, Math.min(1, growthRateFor(plan.ch, seg.cls, key) / 100));
                const next = new Array(dist.length + 1).fill(0);
                for (let k = 0; k < dist.length; k += 1) {
                    next[k] += dist[k] * (1 - p);
                    next[k + 1] += dist[k] * p;
                }
                dist = next;
            });
        }
    });
    return dist;
}

/** あなたの増加分が同じ育て方の分布の上から何％にいるか */
function growthTopPercent(plan, statKeys, yourIncrease) {
    if (yourIncrease <= 0) return 100;
    const dist = growthDistribution(plan, statKeys);
    if (yourIncrease >= dist.length) return 0;
    let tail = 0;
    for (let k = Math.ceil(yourIncrease); k < dist.length; k += 1) tail += dist[k];
    return tail * 100;
}

/** 期待値（小数） */
function growthExpectedMap(plan) {
    return growthExpected(plan, plan.current, plan.segs[plan.segs.length - 1].cls);
}

/** 補正込みの基準値（登場値＋現在の兵種との補正差）。上位％計算の起点 */
function growthBaseMap(plan) {
    return growthExpected(plan, plan.joinLv, plan.segs[plan.segs.length - 1].cls);
}

/** 入力値。未入力の能力は期待値の四捨五入をそのまま使う */
function growthValue(plan, key) {
    const expected = growthExpectedMap(plan);
    const entered = state.growth.values && state.growth.values[key];
    if (entered !== null && entered !== undefined && Number.isFinite(Number(entered))) {
        return Math.round(Number(entered));
    }
    return Math.round(expected[key]);
}

/** 能力ごとの判定 */
function growthStatResult(plan, key, value) {
    const expected = growthExpectedMap(plan);
    const base = growthBaseMap(plan);
    const exp = expected[key];
    const diff = value - exp;
    const levels = plan.segs.reduce((n, seg) => n + seg.levels, 0);
    if (!levels) return { exp, diff, percent: null, verdict: null };
    const percent = growthTopPercent(plan, [key], value - base[key]);
    // 期待値との差が1未満の能力は判定できないため「並」
    const verdict = Math.abs(diff) < 1 ? GROWTH_VERDICTS[2] : growthVerdict(percent);
    return { exp, diff, percent, verdict };
}

function growthFmt1(value) {
    return (Math.round(value * 10) / 10).toFixed(1);
}

function growthFmtDelta(value) {
    const v = Math.round(value * 10) / 10;
    return `${v > 0 ? '+' : ''}${v.toFixed(1)}`;
}

function growthBadge(verdict) {
    if (!verdict) return '<span class="grow-verdict v-none">—</span>';
    return `<span class="grow-verdict ${esc(verdict.cls)}">${esc(verdict.label)}</span>`;
}

/** 兵種の選択肢。なれない兵種も残して「なれない」と明示 */
function growthClassOptions(selectedId, ch) {
    const all = (state.growthClasses || []).slice()
        .sort((a, b) => tierIndex(a.tier) - tierIndex(b.tier) || a.name.localeCompare(b.name, 'ja'));
    const list = all.filter((cls) => !classUnavailable(ch, cls));
    const selected = growthClass(selectedId);
    if (selected && !list.some((cls) => cls.id === selectedId)) list.unshift(selected);
    return list.map((cls) => {
        const bad = classUnavailable(ch, cls);
        const label = `${cls.name}${cls.tier ? `（${cls.tier}）` : ''}${bad ? ' なれない' : ''}`;
        return `<option value="${esc(cls.id)}"${cls.id === selectedId ? ' selected' : ''}>${label}</option>`;
    }).join('');
}

function growthSelect(id) {
    const ch = (state.growthCharacters || []).find((c) => c.id === id || c.name === id);
    state.growth.charId = ch ? ch.id : '';
    state.growth.segments = [];
    state.growth.currentLevel = ch ? ch.start.level : 1;
    state.growth.values = null;
    saveGrowth();
}

function saveGrowth() {
    try {
        window.localStorage.setItem(GROWTH_STORAGE_KEY, JSON.stringify(state.growth));
    } catch (error) {
        // 保存できない環境でもツール自体は動く
    }
}

function loadGrowthState() {
    let saved = null;
    try { saved = JSON.parse(window.localStorage.getItem(GROWTH_STORAGE_KEY) || 'null'); } catch (error) { saved = null; }
    if (saved && typeof saved === 'object') {
        if (typeof saved.charId === 'string') state.growth.charId = saved.charId;
        if (Array.isArray(saved.segments)) {
            state.growth.segments = saved.segments
                .filter((seg) => seg && growthClass(seg.classId))
                .map((seg) => ({ classId: seg.classId, from: Number(seg.from) || 0 }));
        }
        if (Number.isFinite(Number(saved.currentLevel))) state.growth.currentLevel = Number(saved.currentLevel);
        if (GROWTH_CRITERIA.some((c) => c.id === saved.criterion)) state.growth.criterion = saved.criterion;
        if (saved.values && typeof saved.values === 'object') {
            state.growth.values = {};
            STATS.forEach((s) => {
                const v = Number(saved.values[s.key]);
                if (Number.isFinite(v)) state.growth.values[s.key] = Math.round(v);
            });
        }
    }
    if (state.growth.charId && !growthChar()) growthSelect('');
    const selected = growthChar();
    if (selected && selected.class_fixed) state.growth.segments = [];
}

/* ------------------------------------------------- growth rendering -- */

function renderGrowth() {
    const host = document.getElementById('growth-tool');
    if (!host) return;
    const pool = state.growthCharacters || [];
    if (!pool.length) {
        host.innerHTML = emptyState('判定できるキャラクターがありません');
        return;
    }
    const plan = growthPlan();
    const options = pool.slice()
        .sort((a, b) => a.name.localeCompare(b.name, 'ja'))
        .map((c) => `<option value="${esc(c.id)}"${c.id === state.growth.charId ? ' selected' : ''}>${esc(c.name)}（Lv${esc(c.start.level)} ${esc(c.start.class)}）</option>`)
        .join('');

    host.innerHTML = `
        <section class="panel">
            <h3>1. ユニットを選ぶ</h3>
            <div class="toolbar-inner">
                <label class="control">
                    <span>キャラクター</span>
                    <select id="grow-char"><option value="">選択してください</option>${options}</select>
                </label>
            </div>
            <p class="muted">加入時の能力値が確認できる${pool.length}名が対象です。レベル固定のキャラクターは対象外です。因果融合した後の能力値は判定できません。</p>
        </section>
        ${plan ? growthSetupHtml(plan) : ''}
        ${plan ? growthExpectedHtml(plan) : ''}
        ${plan ? growthValuesHtml(plan) : ''}
        ${plan ? growthResultHtml(plan) : ''}
        ${plan ? growthFaqHtml() : ''}`;

    if (plan) wireGrowth(plan);
}

function growthSetupHtml(plan) {
    const ch = plan.ch;
    const startStats = STATS.map((s) => `${s.label}${esc(statValue(ch.start.stats, s.key))}`).join(' ');
    const segRows = (ch.class_fixed ? [] : (state.growth.segments || [])).map((seg, i) => `
        <div class="grow-row">
            <span class="grow-row-label">Lv</span>
            <input type="number" class="grow-num" data-grow-from="${i}" min="${plan.joinLv + 1}" max="${plan.current}" value="${esc(seg.from)}">
            <span>で</span>
            <select data-grow-class="${i}">${growthClassOptions(seg.classId, ch)}</select>
            <span>に変更</span>
            <button type="button" class="copy-btn" data-grow-remove="${i}">削除</button>
        </div>`).join('');

    return `
        <section class="panel">
            <h3>2. 育ててきた兵種と現在Lvを入れる</h3>
            <p class="muted">加入: Lv${esc(plan.joinLv)} ${esc(ch.start.class)} ／ ${startStats}</p>
            ${segRows}
            <div class="grow-row">
                ${ch.class_fixed ? '' : '<button type="button" class="copy-btn" id="grow-add">＋兵種を追加</button>'}
                <span class="grow-row-label">現在 Lv</span>
                <input type="number" class="grow-num" id="grow-lv" min="${plan.joinLv}" max="${GROWTH_MAX_LV}" value="${esc(plan.current)}">
            </div>
            ${ch.class_fixed
                ? '<p class="muted">兵種固定のため兵種変更の区間は追加できません。現在Lvを入れてください。成長率は「キャラの成長率＋固定兵種の成長ボーナス」で計算します。</p>'
                : '<p class="muted">兵種を変えたLvと兵種を足していき、最後に現在Lvを入れてください。成長率は区間ごとに「キャラの成長率＋兵種の成長ボーナス」で切り替わります。</p>'}
        </section>`;
}

function growthExpectedHtml(plan) {
    const rows = [];
    plan.segs.forEach((seg, i) => {
        if (i === 0) return;
        rows.push({ level: seg.from, cls: seg.cls, stats: growthExpected(plan, seg.from, seg.cls) });
    });
    const last = plan.segs[plan.segs.length - 1];
    rows.push({ level: plan.current, cls: last.cls, stats: growthExpected(plan, plan.current, last.cls), current: true });
    rows.push({ level: GROWTH_MAX_LV, cls: last.cls, stats: growthExpected(plan, GROWTH_MAX_LV, last.cls, true) });

    const body = rows.map((row) => {
        const total = STATS.reduce((n, s) => n + row.stats[s.key], 0);
        const tag = row.current ? '（現在）' : (row.level === GROWTH_MAX_LV ? '（Lv99）' : '');
        return `
            <tr${row.current ? ' class="is-current"' : ''}>
                <td>Lv${esc(row.level)}${tag}</td>
                <td>${esc(row.cls ? row.cls.name : '－')}</td>
                ${STATS.map((s) => `<td class="num">${growthFmt1(row.stats[s.key])}</td>`).join('')}
                <td class="num"><strong>${growthFmt1(total)}</strong></td>
            </tr>`;
    }).join('');

    return `
        <section class="panel">
            <h3>期待値の表</h3>
            <p class="muted">兵種を変えたLvごと・現在Lv・Lv99の値です。兵種の能力値補正は加入時の兵種との差分を加えています（登場時ステータスには加入時の補正が乗っているため）。判定の上位％はこの補正の扱いには依存しません。</p>
            <div class="tablewrap">
                <table class="mini grow-expect">
                    <thead>
                        <tr><th>Lv</th><th>兵種</th>${STATS.map((s) => `<th class="num">${esc(s.label)}</th>`).join('')}<th class="num">合計</th></tr>
                    </thead>
                    <tbody>${body}</tbody>
                </table>
            </div>
            <p class="muted">Lv99の行は、今の兵種のままで99まで育てた場合の目安です。</p>
        </section>`;
}

function growthValuesHtml(plan) {
    const rows = STATS.map((s) => {
        const value = growthValue(plan, s.key);
        const result = growthStatResult(plan, s.key, value);
        return `
            <tr data-grow-row="${esc(s.key)}">
                <th>${esc(s.label)}</th>
                <td class="grow-input-cell">
                    <button type="button" class="grow-step" data-grow-step="${esc(s.key)},-1" aria-label="${esc(s.label)}を1下げる">−</button>
                    <input type="number" class="grow-num" data-grow-val="${esc(s.key)}" value="${esc(value)}">
                    <button type="button" class="grow-step" data-grow-step="${esc(s.key)},1" aria-label="${esc(s.label)}を1上げる">＋</button>
                </td>
                <td class="num">${growthFmt1(result.exp)}</td>
                <td class="num grow-diff">${esc(growthFmtDelta(result.diff))}</td>
                <td class="num grow-pct">${result.percent === null ? '—' : `上位 ${growthFmt1(result.percent)}%`}</td>
                <td class="num">${growthBadge(result.verdict)}</td>
            </tr>`;
    }).join('');

    return `
        <section class="panel">
            <h3>3. あなたの能力値</h3>
            <p class="muted">欄には現在Lvの期待値が入っています。ゲーム内の能力値と違う能力だけ直してください。能力を上げるアイテムを使った場合は、上がった分を引いた値を入れてください。</p>
            <div class="tablewrap">
                <table class="mini grow-values">
                    <thead>
                        <tr><th>能力</th><th>あなたの値</th><th class="num">期待値</th><th class="num">差</th><th class="num">上位</th><th class="num">判定</th></tr>
                    </thead>
                    <tbody>${rows}</tbody>
                </table>
            </div>
        </section>`;
}

function growthOverallHtml(plan) {
    const crit = GROWTH_CRITERIA.find((c) => c.id === state.growth.criterion) || GROWTH_CRITERIA[0];
    const levels = plan.segs.reduce((n, seg) => n + seg.levels, 0);
    if (!levels) {
        return '<p class="muted">現在Lvが加入時のLvと同じ間は、まだ成長していないため判定は出ません。Lvが上がってから入れてください。</p>';
    }
    if (!crit.stats) {
        const items = STATS.map((s) => {
            const result = growthStatResult(plan, s.key, growthValue(plan, s.key));
            return `<li>${esc(s.label)}: ${growthBadge(result.verdict)}</li>`;
        }).join('');
        return `<ul class="grow-each">${items}</ul><p class="muted">能力ごとの判定は各能力の行の右側にも表示しています。</p>`;
    }
    const expected = growthExpectedMap(plan);
    const base = growthBaseMap(plan);
    let yourTotal = 0;
    let expTotal = 0;
    let baseTotal = 0;
    crit.stats.forEach((key) => {
        yourTotal += growthValue(plan, key);
        expTotal += expected[key];
        baseTotal += base[key];
    });
    const percent = growthTopPercent(plan, crit.stats, yourTotal - baseTotal);
    const verdict = growthVerdict(percent);
    return `
        <div class="grow-summary">
            <span class="grow-summary-label">上位</span>
            <span class="grow-summary-pct">${growthFmt1(percent)}%</span>
            ${growthBadge(verdict)}
            <span class="muted">あなた ${yourTotal} ／ 期待値 ${growthFmt1(expTotal)}</span>
        </div>`;
}

function growthResultHtml(plan) {
    const crit = GROWTH_CRITERIA.find((c) => c.id === state.growth.criterion) || GROWTH_CRITERIA[0];
    const options = GROWTH_CRITERIA.map((c) =>
        `<option value="${esc(c.id)}"${c.id === crit.id ? ' selected' : ''}>${esc(c.label)}${c.desc ? `（${esc(c.desc)}）` : ''}</option>`).join('');
    return `
        <section class="panel">
            <h3>結果</h3>
            <div class="toolbar-inner">
                <label class="control">
                    <span>判定基準</span>
                    <select id="grow-criterion">${options}</select>
                </label>
                <button type="button" class="copy-btn" id="grow-copy">結果をコピー</button>
            </div>
            <div id="grow-result">${growthOverallHtml(plan)}</div>
            <p class="muted">上位％は、同じキャラを同じ兵種・同じLvまで育てたときに出る能力値のばらつきの中であなたの値が上から何％かです（他のプレイヤーと比べたものではありません）。上位5%以内が神成長、上位6〜25%が良成長、上位26〜74%が並、下位25%がへたれです。</p>
        </section>`;
}

function growthFaqHtml() {
    return `
        <section class="panel">
            <h3>補足</h3>
            <ul class="grow-notes">
                <li>期待値は加入時の能力値に「上がったLvの数×成長率」を足した値です。成長率は区間ごとにキャラの成長率＋兵種の成長ボーナスで切り替わります。</li>
                <li>因果融合した後の能力値は判定の対象外です。融合前の1体の目安として期待値の表は使えます。</li>
                <li>能力を上げるアイテムを使った場合は、上がった分を引いた値を入れてください。</li>
                <li>加入時のLvのままはまだ成長していないため判定は出ません。</li>
                <li>加入時の能力値が確認できていないキャラクターは選べません。</li>
            </ul>
        </section>`;
}

/* -------------------------------------------------- growth behavior -- */

/** 値の入力では該当セルと結果欄だけ更新する（テーブルを作り直さずフォーカスを保つ） */
function updateGrowthStatCell(key) {
    const plan = growthPlan();
    if (!plan) return;
    const value = growthValue(plan, key);
    const result = growthStatResult(plan, key, value);
    const row = document.querySelector(`[data-grow-row="${CSS.escape(key)}"]`);
    if (row) {
        row.querySelector('.grow-diff').textContent = growthFmtDelta(result.diff);
        row.querySelector('.grow-pct').textContent = result.percent === null ? '—' : `上位 ${growthFmt1(result.percent)}%`;
        const badge = row.querySelector('.grow-verdict');
        if (badge) {
            badge.className = `grow-verdict ${result.verdict ? result.verdict.cls : 'v-none'}`;
            badge.textContent = result.verdict ? result.verdict.label : '—';
        }
    }
    const resultHost = document.getElementById('grow-result');
    if (resultHost) resultHost.innerHTML = growthOverallHtml(plan);
}

function growthResultText(plan) {
    const crit = GROWTH_CRITERIA.find((c) => c.id === state.growth.criterion) || GROWTH_CRITERIA[0];
    const lines = [];
    lines.push(`${plan.ch.name} 成長確認（Lv${plan.joinLv}→Lv${plan.current}）`);
    lines.push(`育て方: ${plan.segs.map((seg) => `${seg.cls ? seg.cls.name : '－'} Lv${seg.from}〜${seg.to}`).join(' / ')}`);
    lines.push(`判定基準: ${crit.label}`);
    const levels = plan.segs.reduce((n, seg) => n + seg.levels, 0);
    if (crit.stats) {
        const expected = growthExpectedMap(plan);
        let yourTotal = 0;
        let expTotal = 0;
        crit.stats.forEach((key) => { yourTotal += growthValue(plan, key); expTotal += expected[key]; });
        if (levels) {
            const base = growthBaseMap(plan);
            let baseTotal = 0;
            crit.stats.forEach((key) => { baseTotal += base[key]; });
            const percent = growthTopPercent(plan, crit.stats, yourTotal - baseTotal);
            const verdict = growthVerdict(percent);
            lines.push(`あなた ${yourTotal} ／ 期待値 ${growthFmt1(expTotal)} → 上位 ${growthFmt1(percent)}% ${verdict.label}`);
        } else {
            lines.push(`あなた ${yourTotal} ／ 期待値 ${growthFmt1(expTotal)} → 判定なし（Lvが変わっていない）`);
        }
    }
    STATS.forEach((s) => {
        const value = growthValue(plan, s.key);
        const result = growthStatResult(plan, s.key, value);
        const judge = result.verdict ? result.verdict.label : '判定なし';
        const pct = result.percent === null ? '' : ` 上位 ${growthFmt1(result.percent)}%`;
        lines.push(`${s.label}: ${value}（期待 ${growthFmt1(result.exp)} / 差 ${growthFmtDelta(result.diff)}${pct} ${judge}）`);
    });
    return lines.join('\n');
}

async function copyGrowthResult(button) {
    const plan = growthPlan();
    if (!plan) return;
    const text = growthResultText(plan);
    const idle = button.getAttribute('data-idle') || button.textContent;
    const say = (message, bad) => {
        button.textContent = message;
        button.classList.toggle('is-error', !!bad);
        setTimeout(() => {
            button.textContent = idle;
            button.classList.remove('is-error');
        }, 1800);
    };
    try {
        await navigator.clipboard.writeText(text);
        say('コピーしました');
    } catch (error) {
        // clipboard API は https が必須なので、http では execCommand に逃がす
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
        document.body.appendChild(area);
        area.select();
        let ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
        document.body.removeChild(area);
        say(ok ? 'コピーしました' : 'コピーできませんでした', !ok);
    }
}

function wireGrowth(plan) {
    const host = document.getElementById('growth-tool');
    if (!host) return;
    const ch = plan.ch;

    const charSelect = host.querySelector('#grow-char');
    if (charSelect) {
        charSelect.addEventListener('change', (event) => {
            growthSelect(event.target.value);
            renderGrowth();
        });
    }

    host.querySelectorAll('[data-grow-from]').forEach((input) => {
        input.addEventListener('change', (event) => {
            const i = Number(event.target.getAttribute('data-grow-from'));
            const seg = state.growth.segments[i];
            if (!seg) return;
            seg.from = Number(event.target.value);
            state.growth.values = null;
            saveGrowth();
            renderGrowth();
        });
    });

    host.querySelectorAll('[data-grow-class]').forEach((select) => {
        select.addEventListener('change', (event) => {
            const i = Number(event.target.getAttribute('data-grow-class'));
            const seg = state.growth.segments[i];
            if (!seg) return;
            seg.classId = event.target.value;
            state.growth.values = null;
            saveGrowth();
            renderGrowth();
        });
    });

    host.querySelectorAll('[data-grow-remove]').forEach((button) => {
        button.addEventListener('click', (event) => {
            const i = Number(event.target.getAttribute('data-grow-remove'));
            state.growth.segments.splice(i, 1);
            state.growth.values = null;
            saveGrowth();
            renderGrowth();
        });
    });

    const addButton = host.querySelector('#grow-add');
    if (addButton) {
        addButton.addEventListener('click', () => {
            const segs = state.growth.segments;
            const prevFrom = segs.length ? Number(segs[segs.length - 1].from) : plan.joinLv;
            const from = Math.min(plan.current, prevFrom + 1);
            const lastClassId = segs.length ? segs[segs.length - 1].classId : ch.start.class;
            segs.push({ classId: lastClassId, from });
            state.growth.values = null;
            saveGrowth();
            renderGrowth();
        });
    }

    const levelInput = host.querySelector('#grow-lv');
    if (levelInput) {
        levelInput.addEventListener('change', (event) => {
            state.growth.currentLevel = Number(event.target.value);
            state.growth.values = null;
            saveGrowth();
            renderGrowth();
        });
    }

    host.querySelectorAll('[data-grow-val]').forEach((input) => {
        input.addEventListener('input', (event) => {
            const key = event.target.getAttribute('data-grow-val');
            const value = Number(event.target.value);
            if (!Number.isFinite(value)) return;
            if (!state.growth.values) state.growth.values = {};
            state.growth.values[key] = Math.round(value);
            saveGrowth();
            updateGrowthStatCell(key);
        });
    });

    host.querySelectorAll('[data-grow-step]').forEach((button) => {
        button.addEventListener('click', (event) => {
            const pair = event.target.getAttribute('data-grow-step').split(',');
            const key = pair[0];
            const delta = Number(pair[1]);
            const input = host.querySelector(`[data-grow-val="${CSS.escape(key)}"]`);
            if (!input) return;
            const next = (Number(input.value) || 0) + delta;
            input.value = String(next);
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
    });

    const criterionSelect = host.querySelector('#grow-criterion');
    if (criterionSelect) {
        criterionSelect.addEventListener('change', (event) => {
            state.growth.criterion = event.target.value;
            saveGrowth();
            const resultHost = host.querySelector('#grow-result');
            if (resultHost) resultHost.innerHTML = growthOverallHtml(plan);
        });
    }

    const copyButton = host.querySelector('#grow-copy');
    if (copyButton) {
        copyButton.addEventListener('click', () => copyGrowthResult(copyButton));
    }
}

async function loadGrowthPage() {
    const host = document.getElementById('growth-tool');
    if (!host) return;
    try {
        const [characters, classes] = await Promise.all([
            fetchJson({ file: 'data/characters.json' }),
            fetchJson({ file: 'data/classes.json' })
        ]);
        // 初期値（登場時ステータス）が無いキャラクターは計算できない。
        // レベル固定（神位3名）は成長判定の対象外
        state.growthCharacters = (characters || []).filter((c) => c.start && c.start.stats && !c.level_fixed);
        state.growthClasses = classes || [];
    } catch (error) {
        console.error('Failed to load the growth checker data', error);
        host.innerHTML = `
            <div class="card empty">
                <div class="card-image">📈</div>
                <div class="card-content">
                    <h3 class="card-name">データを読み込めませんでした</h3>
                    <p class="muted">サーバー経由でアクセスしてください（file:// では fetch() が制限されます）</p>
                </div>
            </div>`;
        return;
    }

    loadGrowthState();

    // ?char= が来たらそのキャラで始める（キャラ詳細ページからのリンク用）
    const preset = new URLSearchParams(window.location.search).get('char');
    if (preset) {
        const found = state.growthCharacters.find((c) => c.id === preset || c.name === preset);
        if (found) growthSelect(found.id);
    }
    if (state.growth.charId && !growthChar()) growthSelect('');

    renderGrowth();
    loadMeta();
}

/* -------------------------------------------------------------- boot -- */

/**
 * The data files live in <site root>/data, while pages sit at different depths
 * (index.html, characters/index.html, characters/<name>/index.html). Trying the
 * relative prefixes from the document upwards keeps every page working.
 */
function dataCandidates(file) {
    const candidates = [];
    for (let depth = 0; depth <= 3; depth += 1) {
        candidates.push(`${'../'.repeat(depth)}${file}`);
    }
    return candidates;
}

async function fetchJson(page) {
    let lastError = null;
    for (const candidate of dataCandidates(page.file)) {
        try {
            // GitHub Pages serves data/*.json with max-age=600, so a plain
            // fetch can keep showing the previous data for up to 10 minutes
            // after an update. no-cache revalidates with the server (ETag)
            // on every load, so a reload picks up new data right away while
            // unchanged files still come back as a cheap 304.
            const response = await fetch(candidate, { cache: 'no-cache' });
            if (response.ok) return await response.json();
            lastError = new Error(`${candidate} -> ${response.status}`);
        } catch (error) {
            lastError = error;
        }
    }
    throw lastError || new Error(`could not load ${page.file}`);
}

async function loadData() {
    // per detail pages carry their name in <body data-character="..."> or
    // <body data-class="...">
    const data = document.body && document.body.dataset ? document.body.dataset : null;
    if (data && data.character) {
        loadDetailPage(data.character);
        return;
    }
    if (data && data.class) {
        loadClassDetailPage(data.class);
        return;
    }

    state.type = currentType();
    if (!state.type) return;

    // the hidden-event file is a route-grouped object, so it skips the shared
    // array pipeline (loadData's generic path below) and renders on its own
    if (state.type === 'events') {
        loadEventPage();
        return;
    }

    // the growth checker is a form, not a list: it loads the units and the
    // classes and renders its own panel
    if (state.type === 'growth') {
        loadGrowthPage();
        return;
    }

    const page = get(state.type);
    const container = listElement(state.type);
    if (!container) return;

    try {
        const data = await fetchJson(page);
        state.data = Array.isArray(data) ? data : [];
        state.haystack = buildHaystacks(state.data);
        state.scale = rateScale(state.data);
    } catch (error) {
        console.error(`Failed to load ${page.file}`, error);
        state.data = [];
        container.innerHTML = `
            <div class="card empty">
                <div class="card-image">${page.icon}</div>
                <div class="card-content">
                    <h3 class="card-name">データを読み込めませんでした</h3>
                    <p class="muted">${esc(page.file)} を取得できません（ローカルで index.html を直接開くと制限されます）</p>
                </div>
            </div>`;
        return;
    }

    // The skills page links each holder to their character page, so it needs the
    // character names too. A failure here only costs the links, never the page,
    // so it is not allowed to reject the skills themselves.
    if (state.type !== 'characters') {
        try {
            const people = await fetchJson(get('characters'));
            state.characters = Array.isArray(people) ? people : [];
        } catch (error) {
            console.warn('characters.json not loaded; holder links disabled', error);
            state.characters = [];
        }
    } else {
        state.characters = state.data;
    }

    if (state.data.length) {
        const options = SORT_OPTIONS[state.type] || SORT_OPTIONS.items;
        if (!options.some((o) => o.value === state.sort)) state.sort = options[0].value;
    }

    // the query string wins over the stored defaults, then gets validated so a
    // hand-edited ?view= or ?sort= cannot leave the page in a broken state.
    // loadCompare first, so an explicit ?cmp= overrides the saved selection.
    loadCompare();
    readUrl();
    validateState();

    buildToolbar();
    renderList();
    loadMeta();
}

/**
 * Footer slot for the data-freshness line. Created in JS rather than added to
 * every page so the five hand-written pages stay one-liners.
 */
function metaHost() {
    const footer = document.querySelector('body > footer');
    if (!footer) return null;
    let host = document.getElementById('site-meta');
    if (!host) {
        host = document.createElement('div');
        host.id = 'site-meta';
        footer.appendChild(host);
    }
    return host;
}

async function loadMeta() {
    const host = metaHost();
    if (!host) return;
    try {
        const response = await fetch(assetUrl('data/meta.json'), { cache: 'no-cache' });
        if (!response.ok) return;
        const meta = await response.json();
        if (!meta || !meta.generated_at) return;
        const when = new Date(meta.generated_at);
        if (isNaN(when.getTime())) return;
        const stamp = `${when.getFullYear()}/${when.getMonth() + 1}/${when.getDate()}`;
        const counts = meta.counts || {};
        const bits = [`データ更新: <time datetime="${esc(meta.generated_at)}">${stamp}</time>`];
        if (counts.characters) bits.push(`キャラクター ${counts.characters}`);
        if (counts.classes) bits.push(`兵種 ${counts.classes}`);
        if (counts.skills) bits.push(`スキル ${counts.skills}`);
        if (counts.events) bits.push(`隠しイベント ${counts.events}`);
        host.innerHTML = `<p class="meta-line">${bits.join(' ｜ ')}</p>`;
    } catch (error) {
        // no meta.json (or offline): the footer just stays as it was
    }
}

document.addEventListener('DOMContentLoaded', () => {
    mountThemeToggle();
    applyTheme('');   // no stored choice yet: start from the OS preference
    if (window.matchMedia) {
        const mq = window.matchMedia('(prefers-color-scheme: dark)');
        // only follow the OS while the visitor has not chosen explicitly
        const onChange = () => { if (!storedTheme()) applyTheme(''); };
        if (mq.addEventListener) mq.addEventListener('change', onChange);
        else if (mq.addListener) mq.addListener(onChange);
    }
});

document.addEventListener('DOMContentLoaded', loadData);

