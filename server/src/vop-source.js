// Everything the server reads from the Void Order Prison's site (vo-p.com) goes through here. The bounty board comes
// from the site's public API (https://vo-p.com/api-docs: read-only, no key), with the page itself as the fallback if the
// API can't be read; the hunting board has no API and is read from its page.
//
// What the rest of the server sees:
//   fetchHunting(page) → { ok, problems, contracts, wanted, debtors, totals, page, pages }
//     the volunteers' hunting board, one page: see hunt-board.js (Contract, Wanted, HuntBoard) for each field;
//     `pages` are the other pages' numbers.
//   fetchBounties(page) → { ok, problems, inmates, page: { n, of }, total }
//     one page of the bounty board, the escaped inmates by bounty: each inmate is
//     { id, code, member, name, threat, bounty, escapedFor, tags, status, url }: `id` their file's number, `code` the
//     prison number ("VOP-000408"), `member` their Bondage Club member number (null if missing), `threat` e.g. "HIGH",
//     `bounty` in L$, `escapedFor` as written ("2 MO, 4 DAYS"), `status` "escaped", `url` their file.
//     The list itself carries the member number (the files' "Bondage Club Identity"), so files aren't fetched.
// Each never throws: a page that can't be fetched or read gives ok: false with the problems.
import { HUNT_BOARD_URL, decodeEntities, huntBoardPages, parseHuntBoard } from './hunt-board.js';

/** The prison's registry: the escaped inmates, highest bounty first. */
export const BOUNTY_BOARD_URL = 'https://vo-p.com/index.php?status=escaped&sort=bounty';
/** The prison's public API (read-only actions need no key). */
export const VOP_API = 'https://vo-p.com/api.php';
/**
 * The prison's board for the Order (action=order_bounty_board): every escaped inmate and every active contract,
 * player-posted and Void Order-applied, with who claimed what. It takes the Order's key (X-Order-Api-Key), kept as the
 * server's VOP_ORDER_KEY secret: never in the add-on, which players can read.
 */
export const ORDER_BOARD_URL = `${VOP_API}?action=order_bounty_board`;

/** How the server introduces itself to the site. */
const AGENT = 'VoidOrderAddon/1.0';

/** A page's HTML, or '' with the reason in `problems`. */
async function page(url, problems) {
	try {
		const res = await fetch(url, { headers: { 'User-Agent': AGENT }, signal: AbortSignal.timeout(15000) });
		if (!res.ok) {
			problems.push(`HTTP ${res.status}`);
			return '';
		}
		return await res.text();
	} catch (e) {
		problems.push(`fetch failed: ${String(e)}`);
		return '';
	}
}

/**
 * One page of the volunteers' hunting board.
 * @param {number} n the page (1 first)
 * @param {string} [base] the board's address (a test server points elsewhere)
 */
export async function fetchHunting(n = 1, base = HUNT_BOARD_URL) {
	const url = n > 1 ? `${base}?p=${n}` : base;
	const problems = [];
	const html = await page(url, problems);
	if (!html) {
		return { ok: false, problems, contracts: [], wanted: [], debtors: [], totals: null, page: null, pages: [] };
	}
	const board = parseHuntBoard(html, base);
	const pages = huntBoardPages(html, base)
		.map((u) => Number(new URL(u).searchParams.get('p') || 1))
		.filter((p) => Number.isInteger(p) && p !== n);
	return { ...board, pages: [...new Set(pages)].sort((a, b) => a - b) };
}

/** The text of a piece of HTML: tags dropped, entities decoded, spaces folded. */
const text = (/** @type {string} */ html) =>
	decodeEntities(String(html || '').replace(/<[^>]*>/g, ' '))
		.replace(/\s+/g, ' ')
		.trim();

/**
 * One page of the registry's escaped inmates, read from its HTML. Never throws.
 * @param {string} html
 * @param {string} [base] the page's address, for the files' links
 */
export function parseBountyBoard(html, base = BOUNTY_BOARD_URL) {
	const problems = [];
	const inmates = [];
	if (typeof html !== 'string' || !html.includes('inmate-card')) {
		return { ok: false, problems: ['no inmate cards on the page'], inmates, page: null, total: null };
	}
	const cards = html.split(/<div class="inmate-card">/).slice(1);
	for (const raw of cards) {
		const card = raw.split(/<!-- ══ PAGINATION|<div class="pagination">/)[0];
		const id = Number((/inmate\.php\?id=(\d+)/.exec(card) || [])[1]) || null;
		const bar = /card-barcode">([^<]*)</.exec(card);
		const barText = bar ? text(bar[1]) : '';
		const code = (/VOP-\d+/.exec(barText) || [''])[0];
		const member = Number((/·\s*(\d{1,9})\s*$/.exec(barText) || [])[1]) || null;
		const name = text((/<div class="card-name">([\s\S]*?)<\/div>/.exec(card) || [])[1]);
		const threat = ((/class="card-threat threat-([a-z]+)"/.exec(card) || [])[1] || '').toUpperCase();
		const bountyText = (/([\d,]+)\s*L\$\s*BOUNTY/i.exec(card) || [])[1];
		const status = (/stamp stamp-([a-z]+)/.exec(card) || [])[1] || '';
		const metas = [...card.matchAll(/<div class="card-meta"[^>]*>([\s\S]*?)<\/div>/g)].map((m) => text(m[1]));
		const escapedFor = (metas.find((m) => /\b(DAY|DAYS|MO|HOUR|HOURS|MIN)\b/.test(m) && !/BOUNTY|Admitted/i.test(m)) || '')
			.replace(/^[^0-9A-Z]+/, '')
			.trim();
		const tags = [...card.matchAll(/<span class="tag-badge[^"]*">([\s\S]*?)<\/span>/g)].map((m) => text(m[1])).filter(Boolean);
		if (!code || !name) {
			problems.push(`a card without ${!code ? 'a prison number' : 'a name'}`);
			continue;
		}
		inmates.push({
			id,
			code,
			member,
			name,
			threat,
			bounty: bountyText ? Number(bountyText.replace(/,/g, '')) : null,
			escapedFor,
			tags,
			status,
			url: id ? new URL(`inmate.php?id=${id}`, base).href : null,
		});
	}
	const info = /PAGE\s+(\d+)\s*\/\s*(\d+)\s*(?:&mdash;|—|-)\s*(\d+)\s*RESULTS/i.exec(html);
	return {
		ok: !problems.length && inmates.length > 0,
		problems,
		inmates,
		page: info ? { n: Number(info[1]), of: Number(info[2]) } : null,
		total: info ? Number(info[3]) : null,
	};
}

/**
 * How long ago, as the site writes it ("2 MO, 4 DAYS", "3 DAYS", "5 HOURS", "12 MIN"), from the API's time (UTC,
 * "2026-11-24 05:57:58").
 */
export function outFor(at, now = Date.now()) {
	const t = Date.parse(`${String(at || '').replace(' ', 'T')}Z`);
	if (!Number.isFinite(t)) {
		return '';
	}
	const mins = Math.max(0, Math.floor((now - t) / 60000));
	const days = Math.floor(mins / 1440);
	const n = (/** @type {number} */ v, /** @type {string} */ one, /** @type {string} */ many) => `${v} ${v === 1 ? one : many}`;
	if (days >= 30) {
		const rest = days % 30;
		return `${Math.floor(days / 30)} MO${rest ? `, ${n(rest, 'DAY', 'DAYS')}` : ''}`;
	}
	if (days) {
		return n(days, 'DAY', 'DAYS');
	}
	return mins >= 60 ? n(Math.floor(mins / 60), 'HOUR', 'HOURS') : `${mins} MIN`;
}

/**
 * One page of the API's escaped inmates (action=inmates&status=escaped), in the bounty board's shape. Never throws.
 * @param {any} json
 * @param {number} [now]
 */
export function parseApiInmates(json, now = Date.now()) {
	const problems = [];
	const inmates = [];
	const list = json && Array.isArray(json.data) ? json.data : null;
	if (!list) {
		return { ok: false, problems: ["not the API's inmate list"], inmates, page: null, total: null };
	}
	for (const x of list) {
		const code = typeof x.barcode === 'string' && /^VOP-\d+$/.test(x.barcode) ? x.barcode : '';
		const name = decodeEntities(String(x.name ?? '')).trim();
		if (!code || !name) {
			problems.push(`an inmate without ${!code ? 'a prison number' : 'a name'}`);
			continue;
		}
		const id = Number(x.id) || null;
		inmates.push({
			id,
			code,
			member: Number(x.bc_id) || null,
			name,
			threat: String(x.threat_level || '').toUpperCase(),
			bounty: Number.isFinite(Number(x.bounty_value)) ? Number(x.bounty_value) : null,
			escapedFor: outFor(x.escaped_at, now),
			// (the API's tags are slugs, "casino-debt": written as the site shows them, "Casino Debt")
			tags: Array.isArray(x.tags)
				? x.tags
						.map((t) => decodeEntities(String(t)).trim().replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()))
						.filter(Boolean)
				: [],
			status: String(x.status || ''),
			url: id ? `https://vo-p.com/inmate.php?id=${id}` : null,
		});
	}
	const per = Number(json.per_page) || list.length || 1;
	const total = Number.isFinite(Number(json.total)) ? Number(json.total) : null;
	return {
		ok: !problems.length,
		problems,
		inmates,
		page: { n: Number(json.page) || 1, of: total === null ? 1 : Math.max(1, Math.ceil(total / per)) },
		total,
	};
}

/**
 * One page of the bounty board (the escaped inmates): from the prison's API, or its page if the API can't be read.
 * @param {number} n the page (1 first)
 * @param {string} [base] the list's address (a test server points elsewhere: then only its page is read)
 */
export async function fetchBounties(n = 1, base = BOUNTY_BOARD_URL) {
	const problems = [];
	if (base === BOUNTY_BOARD_URL) {
		const raw = await page(`${VOP_API}?action=inmates&status=escaped&page=${n}`, problems);
		if (raw) {
			try {
				const board = parseApiInmates(JSON.parse(raw));
				if (board.inmates.length || board.total === 0) {
					return board;
				}
				problems.push(...board.problems);
			} catch (e) {
				problems.push(`API answer unreadable: ${String(e)}`);
			}
		}
	}
	const url = n > 1 ? `${base}&page=${n}` : base;
	const html = await page(url, problems);
	return html ? parseBountyBoard(html, base) : { ok: false, problems, inmates: [], page: null, total: null };
}

/** A text field from the prison's board, trimmed and cut to a sane length (the board is kept in storage). */
const short = (/** @type {any} */ v, /** @type {number} */ max = 300) => {
	const t = decodeEntities(String(v ?? '')).replace(/\s+/g, ' ').trim();
	return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const num = (/** @type {any} */ v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const member = (/** @type {any} */ v) => Number(v) || null;

/**
 * The prison's board for the Order, read into plain data. Never throws.
 *   escaped: [{ code, name, member, bounty, bountyBase, threat, tags, escapedFor, info, sentence, releaseDate, claimed,
 *     claimedAt, claimedBy, claimedByMember, url }]
 *   contracts: [{ code, poster, posterMember, target, targetMember, amount, amountBase, tauntBonus, reason, source,
 *     status, claimed, claimedBy, claimedByMember, created, expires }] (source: "player" or what the prison calls a
 *     Void Order-applied one)
 * @param {any} json
 * @param {number} [now]
 */
export function parseOrderBoard(json, now = Date.now()) {
	const problems = [];
	if (!json || typeof json !== 'object' || !Array.isArray(json.escaped) || !Array.isArray(json.contracts)) {
		return { ok: false, problems: ["not the prison's Order board"], escaped: [], contracts: [], counts: null, generatedAt: '' };
	}
	const escaped = [];
	for (const x of json.escaped) {
		const code = typeof x.barcode === 'string' && /^VOP-\d+$/.test(x.barcode) ? x.barcode : '';
		const name = short(x.name, 80);
		if (!code || !name) {
			problems.push(`an escaped inmate without ${!code ? 'a prison number' : 'a name'}`);
			continue;
		}
		escaped.push({
			code,
			name,
			member: member(x.bc_id),
			bounty: num(x.bounty_value),
			bountyBase: num(x.bounty_value_base),
			threat: String(x.threat_level || '').toUpperCase(),
			tags: Array.isArray(x.tags)
				? x.tags.map((t) => short(t, 40).replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())).filter(Boolean).slice(0, 8)
				: [],
			escapedFor: outFor(x.escaped_at, now),
			info: short(x.info),
			sentence: short(x.sentence, 120),
			releaseDate: short(x.release_date, 40),
			claimed: !!x.claimed,
			claimedAt: short(x.claimed_at, 40),
			claimedBy: short(x.claimed_by_hunter, 80),
			claimedByMember: member(x.claimed_by_bc_id),
			url: null,
		});
	}
	const contracts = [];
	for (const x of json.contracts) {
		const code = short(x.code, 40);
		const target = short(x.target_name, 80);
		if (!code || !target) {
			problems.push(`a contract without ${!code ? 'a code' : 'a target'}`);
			continue;
		}
		contracts.push({
			code,
			poster: short(x.poster_name, 80),
			posterMember: member(x.poster_bc_id),
			target,
			targetMember: member(x.target_bc_id),
			amount: num(x.amount),
			amountBase: num(x.amount_base),
			tauntBonus: num(x.taunt_bonus),
			reason: short(x.reason),
			source: short(x.source, 40).toLowerCase(),
			status: short(x.status, 40).toLowerCase(),
			claimed: !!x.claimed,
			claimedBy: short(x.claimed_by_hunter, 80),
			claimedByMember: member(x.claimed_by_bc_id),
			created: short(x.created_at, 40),
			expires: short(x.expires_at, 40),
		});
	}
	const counts = json.counts && typeof json.counts === 'object' ? { escaped: num(json.counts.escaped), contracts: num(json.counts.contracts) } : null;
	return { ok: !problems.length, problems, escaped, contracts, counts, generatedAt: short(json.generated_at, 40) };
}

/**
 * The prison's board for the Order, with the Order's key. `etag` from the last read: if nothing changed the prison
 * answers 304 and this gives { ok: true, same: true }. Never throws.
 * @param {string} key
 * @param {string} [etag]
 * @param {string} [url] (a test server points elsewhere)
 */
export async function fetchOrderBoard(key, etag = '', url = ORDER_BOARD_URL) {
	if (!key) {
		return { ok: false, problems: ['no key'], same: false };
	}
	try {
		/** @type {Record<string, string>} */
		const headers = { 'User-Agent': AGENT, 'X-Order-Api-Key': key };
		if (etag) {
			headers['If-None-Match'] = etag;
		}
		const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
		if (res.status === 304) {
			return { ok: true, same: true, problems: [] };
		}
		if (!res.ok) {
			return { ok: false, same: false, problems: [`HTTP ${res.status}`] };
		}
		const board = parseOrderBoard(await res.json());
		return { ...board, ok: board.escaped.length > 0 || board.contracts.length > 0 || board.ok, same: false, etag: res.headers.get('ETag') || '' };
	} catch (e) {
		return { ok: false, same: false, problems: [`fetch failed: ${String(e)}`] };
	}
}
