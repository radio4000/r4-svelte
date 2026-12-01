import {describe, expect, test} from 'vitest'
import {claimBroadcast, refreshBroadcast, endBroadcast, CLOSED_AT} from './broadcast-session.js'

const STALE_MS = 60000
const OR_SPLIT = /,(?=\w+\.)/
const OR_PART = /^(\w+)\.(lt|eq)\."(.*)"$/

/**
 * The broadcast table as PostgREST serves it: channel_id is the primary key, created_at is
 * stamped on insert and updated_at on every write, both by the server's clock. Every call
 * yields first, so concurrent calls interleave like requests.
 */
function fakeDb() {
	/** @type {Map<string, Record<string, any>>} */
	const rows = new Map()
	const server = {now: Date.parse('2026-12-01T12:00:00Z')}
	let inserts = 0
	const tick = () => new Promise((r) => setTimeout(r, 0))
	const iso = (ms) => new Date(ms).toISOString()

	/** Parse the `a.op."value",b.op."value"` filters claimBroadcast sends to `or()`. */
	function parseOr(expr) {
		const tests = expr.split(OR_SPLIT).map((part) => {
			const [, key, op, value] = /** @type {RegExpMatchArray} */ (part.match(OR_PART))
			const a = (r) => Date.parse(r[key])
			const b = Date.parse(value)
			return op === 'lt' ? (r) => a(r) < b : (r) => a(r) === b
		})
		return (r) => tests.some((t) => t(r))
	}

	function from() {
		/** @type {{op?: string, row?: any, filters: ((r: any) => boolean)[]}} */
		const q = {filters: []}
		const run = async () => {
			await tick()
			const matching = () => [...rows.values()].filter((r) => q.filters.every((f) => f(r)))
			if (q.op === 'insert') {
				if (rows.has(q.row.channel_id)) return {data: null, error: {code: '23505'}}
				// Distinct even within one server millisecond, like Postgres' microseconds.
				const created = iso(server.now + ++inserts)
				const row = {...q.row, created_at: created, updated_at: iso(server.now)}
				rows.set(row.channel_id, row)
				return {data: row, error: null}
			}
			if (q.op === 'update') {
				const hit = matching()
				for (const r of hit) {
					Object.assign(r, q.row, {created_at: r.created_at, updated_at: iso(server.now)})
				}
				return {data: hit, error: null}
			}
			if (q.op === 'delete') {
				for (const r of matching()) rows.delete(r.channel_id)
			}
			return {data: null, error: null}
		}
		/** @param {Partial<typeof q>} change */
		const set = (change) => {
			Object.assign(q, change)
			return query
		}
		/** @param {(r: any) => boolean} filter */
		const where = (filter) => {
			q.filters.push(filter)
			return query
		}
		const query = {
			insert: (row) => set({op: 'insert', row}),
			update: (row) => set({op: 'update', row}),
			delete: () => set({op: 'delete'}),
			eq: (k, v) => where((r) => r[k] === v),
			or: (expr) => where(parseOr(expr)),
			select: () => query,
			single: () => query,
			throwOnError: async () => {
				const res = await run()
				if (res.error) throw res.error
				return res
			}
		}
		return query
	}
	const serverNow = async () => server.now
	return {db: {from}, rows, server, serverNow}
}

const CHANNEL = 'robot'
/** A window's row, stamped by its own clock, which may be off. */
const row = (by, clockMs = Date.now()) => ({
	channel_id: CHANNEL,
	track_played_at: new Date(clockMs).toISOString(),
	decks: [{by}]
})

describe('broadcast sessions', () => {
	test('two windows starting at once: only one goes live', async () => {
		const {db, rows, serverNow} = fakeDb()
		const [a, b] = await Promise.all([
			claimBroadcast(db, row('A'), serverNow, STALE_MS),
			claimBroadcast(db, row('B'), serverNow, STALE_MS)
		])
		expect([a, b].filter(Boolean)).toHaveLength(1)
		expect(rows.get(CHANNEL)?.decks[0].by).toBe(a ? 'A' : 'B')
	})

	test('a window whose clock runs minutes ahead can not take over a live broadcast', async () => {
		const {db, rows, server, serverNow} = fakeDb()
		const slowClock = server.now - 2 * 60000
		const fastClock = server.now + 2 * 60000
		const a = await claimBroadcast(db, row('A', slowClock), serverNow, STALE_MS)
		server.now += 15000
		expect(await refreshBroadcast(db, row('A', slowClock + 15000), /** @type {string} */ (a))).toBe(
			true
		)

		const b = await claimBroadcast(db, row('B', fastClock), serverNow, STALE_MS)
		expect(b).toBeNull()
		expect(rows.get(CHANNEL)).toMatchObject({created_at: a, decks: [{by: 'A'}]})
	})

	test('a broadcast silent for a minute of server time is taken over, once', async () => {
		const {db, rows, server, serverNow} = fakeDb()
		const a = await claimBroadcast(db, row('A'), serverNow, STALE_MS)
		server.now += STALE_MS + 1000
		const [b, c] = await Promise.all([
			claimBroadcast(db, row('B'), serverNow, STALE_MS),
			claimBroadcast(db, row('C'), serverNow, STALE_MS)
		])
		expect([b, c].filter(Boolean)).toHaveLength(1)
		expect(rows.get(CHANNEL)?.created_at).not.toBe(a)
	})

	test('a closed tab does not block a new broadcast', async () => {
		const {db, rows, serverNow} = fakeDb()
		const a = /** @type {string} */ (await claimBroadcast(db, row('A'), serverNow, STALE_MS))
		await refreshBroadcast(db, {channel_id: CHANNEL, track_played_at: CLOSED_AT}, a)
		const b = await claimBroadcast(db, row('B'), serverNow, STALE_MS)
		expect(b).toBeTruthy()
		expect(rows.get(CHANNEL)?.created_at).toBe(b)
	})

	test('a window that missed a Stop and a restart can not take the new broadcast over', async () => {
		const {db, rows, serverNow} = fakeDb()
		const a = /** @type {string} */ (await claimBroadcast(db, row('A'), serverNow, STALE_MS))

		// A goes offline. Window B stops the broadcast, then someone starts a new one.
		await endBroadcast(db, CHANNEL, a)
		const c = /** @type {string} */ (await claimBroadcast(db, row('C'), serverNow, STALE_MS))
		expect(c).not.toBe(a)

		// A comes back: its heartbeat, resume and stop all miss, and the new broadcast stands.
		expect(await refreshBroadcast(db, row('A'), a)).toBe(false)
		await endBroadcast(db, CHANNEL, a)
		expect(rows.get(CHANNEL)).toMatchObject({created_at: c, decks: [{by: 'C'}]})
		expect(await refreshBroadcast(db, row('C'), c)).toBe(true)
	})
})
