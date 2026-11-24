// Checks the readers for the Void Order Prison's pages: node test-vop-source.js. The fixtures are made up in the
// site's markup (the repo is public).
import { readFileSync } from 'node:fs';
import { outFor, parseApiInmates, parseBountyBoard, parseOrderBoard } from './src/vop-source.js';

let failed = 0;
let passed = 0;
const check = (ok, what, got) => {
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok || got === undefined ? '' : ` (got ${JSON.stringify(got).slice(0, 400)})`}`);
	if (ok) passed++;
	else failed++;
};
const page = readFileSync(new URL('./test/fixtures/bounty-board.html', import.meta.url), 'utf8');

const board = parseBountyBoard(page);
check(board.ok && board.inmates.length === 2, 'the bounty board reads cleanly', board.problems);
check(board.page && board.page.n === 1 && board.page.of === 10 && board.total === 118, 'its page and total', [board.page, board.total]);
const [one, two] = board.inmates;
check(
	one.id === 421 &&
		one.code === 'VOP-000408' &&
		one.member === 100101 &&
		one.name === 'Escapee & One' &&
		one.threat === 'CRITICAL' &&
		one.bounty === 217657242 &&
		one.escapedFor === '2 MO, 4 DAYS' &&
		one.tags.join() === 'Violent' &&
		one.status === 'escaped' &&
		one.url === 'https://vo-p.com/inmate.php?id=421',
	'an inmate: file, prison number, member number, threat, bounty, time out, tags',
	one,
);
check(two.threat === 'HIGH' && two.tags.length === 0 && two.member === 100102, 'another, without tags', two);
const changed = parseBountyBoard(page.replaceAll('card-barcode', 'barcode'));
check(!changed.ok && changed.problems.length === 2, 'a changed page gives problems, not errors', changed.problems);
check(!parseBountyBoard('').ok && !parseBountyBoard(null).ok, 'an empty page is not ok');

// The API's escaped inmates (action=inmates&status=escaped), read into the same shape. Made-up data.
const now = Date.parse('2026-11-24T12:00:00Z');
const api = parseApiInmates(
	{
		data: [
			{ id: 501, barcode: 'VOP-000501', name: 'Runner &amp; Two', status: 'escaped', threat_level: 'medium', bc_id: '100202', tags: ['casino-debt'], escaped_at: '2026-09-20 10:00:00', bounty_value: 165000 },
			{ id: 502, barcode: 'VOP-000502', name: 'No Number', status: 'escaped', threat_level: 'low', bc_id: '', tags: [], escaped_at: '2026-11-24 07:00:00', bounty_value: 0 },
			{ id: 503, barcode: 'bad', name: 'Broken' },
		],
		page: 2,
		per_page: 50,
		total: 115,
	},
	now,
);
const [r1, r2] = api.inmates;
check(api.inmates.length === 2 && api.problems.length === 1 && !api.ok, 'the API list reads, a record without a prison number is skipped and said', api.problems);
check(
	r1.id === 501 && r1.code === 'VOP-000501' && r1.member === 100202 && r1.name === 'Runner & Two' && r1.threat === 'MEDIUM' && r1.bounty === 165000 &&
		r1.escapedFor === '2 MO, 5 DAYS' && r1.tags.join() === 'Casino Debt' && r1.status === 'escaped' && r1.url === 'https://vo-p.com/inmate.php?id=501',
	'an API inmate: file, prison number, member number, threat, bounty, time out, tags as the site shows them',
	r1,
);
check(r2.member === null && r2.bounty === 0 && r2.escapedFor === '5 HOURS', 'no member number is null; hours out', r2);
check(api.page.n === 2 && api.page.of === 3 && api.total === 115, 'its page and total from the API', [api.page, api.total]);
check(!parseApiInmates({ nope: 1 }).ok && !parseApiInmates(null).ok, 'something that is not the API list is refused');
check(outFor('2026-11-24 11:48:00', now) === '12 MIN' && outFor('2026-11-23 12:00:00', now) === '1 DAY' && outFor('nope', now) === '', 'time out, as the site writes it');

// The prison's board for the Order (made up, in its documented fields).
const ob = parseOrderBoard(
	{
		escaped: [
			{ barcode: 'VOP-000601', name: 'Out &amp; About', bc_id: '100700', bounty_value: 9000, bounty_value_base: 8000, threat_level: 'high', tags: ['casino-debt'], escaped_at: '2026-11-23 12:00:00', info: 'x'.repeat(500), sentence: '5 years', release_date: '2031-01-01', claimed: true, claimed_at: '2026-11-24 10:00:00', claimed_by_hunter: 'Hal', claimed_by_bc_id: '100800' },
			{ barcode: 'nope', name: 'Bad' },
		],
		contracts: [{ code: 'VO-1', poster_bc_id: '1', poster_name: 'The Order', target_bc_id: '100900', target_name: 'Someone', amount: 500, amount_base: 400, taunt_bonus: 100, reason: 'Because', source: 'VO', status: 'Open', claimed: false, created_at: '2026-11-24 10:00:00', expires_at: '2026-12-24 10:00:00' }],
		counts: { escaped: 2, contracts: 1 },
		generated_at: '2026-11-24T22:00:00+00:00',
	},
	now,
);
const [oe] = ob.escaped;
const [oc] = ob.contracts;
check(ob.escaped.length === 1 && ob.problems.length === 1 && oe.name === 'Out & About' && oe.member === 100700 && oe.threat === 'HIGH' && oe.tags.join() === 'Casino Debt' && oe.escapedFor === '1 DAY' && oe.claimed && oe.claimedBy === 'Hal' && oe.claimedByMember === 100800 && oe.info.length === 300, 'the Order board: an escaped inmate with who claimed them (long text cut)', oe);
check(oc.code === 'VO-1' && oc.targetMember === 100900 && oc.posterMember === 1 && oc.amount === 500 && oc.tauntBonus === 100 && oc.source === 'vo' && oc.status === 'open' && oc.expires === '2026-12-24 10:00:00' && !oc.claimed, 'a contract: target, poster, amount, source, status, dates', oc);
check(ob.counts.escaped === 2 && ob.counts.contracts === 1 && !parseOrderBoard({ escaped: [] }).ok && !parseOrderBoard(null).ok, 'its counts; something else is refused');

console.log(`\n${passed} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
