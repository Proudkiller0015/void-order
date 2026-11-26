// The Void Order Prison's site (vo-p.com) talking to the Order, and the Order telling it its members' ranks.
// Both sides sign with one shared secret, the server's VOP_PUSH_SECRET (set with `npx wrangler secret put`, never in
// the repo or the add-on). Without it, neither happens.
//
//   POST /vop: the prison tells the Order something changed on its board (a hunter claimed someone). The body is
//     signed "X-VOP-Signature: sha256=<hex HMAC-SHA256 of the body>". The board is then read again (see readPrison).
//   update_vo_rank: the Order tells the prison a member's rank and branch, by their member number (which is the
//     member's Bondage Club number), with the secret as X-VO-Push-Secret. Only what changed since the last push is sent.

/** Where ranks go (VOP_RANK_URL for a test server). */
export const VOP_RANK_URL = 'https://vo-p.com/api.php?action=update_vo_rank';
/** The longest body /vop takes, in bytes. */
export const VOP_BODY_MAX = 20000;
/** The prison's board is read again at most once per this long, however many events come in (ms). */
export const VOP_READ_GAP = 10000;
/** Most ranks sent in one go (more wait for the next), and how long a refused one waits before it's tried again (ms). */
export const VOP_PUSH_RUN = 10;
export const VOP_PUSH_RETRY = 24 * 3600 * 1000;

/** The shared secret, or '' when it isn't set (too short counts as not set). */
export function vopSecret(env) {
	const s = typeof env.VOP_PUSH_SECRET === 'string' ? env.VOP_PUSH_SECRET.trim() : '';
	return s.length >= 32 ? s : '';
}

/** Whether `header` ("sha256=<hex>") is the HMAC-SHA256 of `body` (bytes) with `secret`. Compared in constant time. */
export async function vopSigned(secret, body, header) {
	const m = /^sha256=([0-9a-f]{64})$/i.exec((header || '').trim());
	if (!secret || !m) {
		return false;
	}
	const sig = new Uint8Array(m[1].match(/../g).map((h) => parseInt(h, 16)));
	try {
		const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
		return await crypto.subtle.verify('HMAC', key, sig, body);
	} catch (e) {
		return false;
	}
}

/**
 * The top-level keys of an event's body, for the log (its shape isn't documented yet, so nothing else is read).
 * @returns {string[]}
 */
export function eventKeys(text) {
	try {
		const x = JSON.parse(text);
		return x && typeof x === 'object' && !Array.isArray(x) ? Object.keys(x).slice(0, 30).map((k) => k.slice(0, 40)) : [typeof x];
	} catch (e) {
		return ['(not JSON)'];
	}
}

/**
 * Sends one member's rank. Returns 'ok', 'refused' (the prison answered no for this member, e.g. not linked) or
 * 'stop' (bad secret, the site down or unreachable: nothing more is sent this time).
 */
export async function pushRank(url, secret, n, rank, branch) {
	try {
		const res = await fetch(url, {
			method: 'POST',
			headers: { 'content-type': 'application/json', 'X-VO-Push-Secret': secret, 'User-Agent': 'VoidOrderAddon/1.0' },
			body: JSON.stringify({ vo_member_number: n, vo_rank: rank, vo_branch: branch }),
			signal: AbortSignal.timeout(15000),
		});
		await res.body?.cancel();
		if (res.ok) {
			return 'ok';
		}
		if (res.status === 401 || res.status === 403 || res.status === 429 || res.status >= 500) {
			console.warn('vop rank push: HTTP', res.status, '(stopping this run)');
			return 'stop';
		}
		console.warn('vop rank push: member', n, 'refused, HTTP', res.status);
		return 'refused';
	} catch (e) {
		console.warn('vop rank push: failed', String(e));
		return 'stop';
	}
}
